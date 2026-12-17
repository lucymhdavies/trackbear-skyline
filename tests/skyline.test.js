import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validate, summarize, readExport } from '../src/data.js';
import { generateModel } from '../src/model.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
const rows = [
    { id: 1, state: 'active', date: '2024-01-01', measure: 'word', count: 100, workId: 1 },
    { id: 2, state: 'active', date: '2024-01-01', measure: 'word', count: 300, workId: 1 },
    { id: 3, state: 'active', date: '2024-01-07', measure: 'word', count: 1600, workId: 1 },
    { id: 4, state: 'active', date: '2024-01-08', measure: 'word', count: 0, workId: 1 },
    { id: 5, state: 'active', date: '2024-02-29', measure: 'word', count: 50, workId: 2 },
];
const data = validate({
    projects: [
        { id: 1, title: 'One' },
        { id: 2, title: 'Two' },
    ],
    tallies: rows,
});
test('sums sessions, filters project and cutoff, preserves Monday alignment and zero entries', () => {
    const s = summarize(data, '1', 2024, '2024-02-29');
    assert.equal(s.total, 2000);
    assert.equal(s.active, 2);
    assert.equal(s.days[0].day, 0);
    assert.equal(s.days[6].day, 6);
    assert.equal(s.days[7].week, 1);
    assert.equal(s.days[7].logged, true);
    assert.equal(s.days[1].logged, false);
    assert.equal(s.end, '2024-02-29');
});
test('supports leap days without double-counting other export sections', () => {
    const s = summarize(data, 'all', 2024, '2024-02-29');
    assert.equal(s.days.length, 60);
    assert.equal(s.total, 2050);
});
test('rejects invalid and duplicate word records', () => {
    assert.throws(() => validate({ projects: [], tallies: [...rows, rows[0]] }), /Duplicate/);
    assert.throws(() => validate({ projects: [], tallies: [{ ...rows[0], count: -2 }] }), /Negative/);
});
test('binary STL has finite coordinates, readable geometry and correct linear and square-root peaks', async () => {
    const font = JSON.parse(fs.readFileSync('public/model-font.json'));
    const s = summarize(data, '1', 2024, '2024-01-08');
    for (const mode of ['sqrt', 'raw']) {
        const m = await generateModel(s, 'Test', mode, font);
        assert.equal(m.buffer.byteLength, 84 + 50 * m.triangles);
        const geo = new STLLoader().parse(m.buffer);
        geo.computeBoundingBox();
        assert.ok(
            Math.abs(geo.boundingBox.max.z - (mode === 'raw' ? 40 : Math.sqrt(1600 * 1000) * 0.025)) < 0.001,
        );
        assert.equal(geo.boundingBox.min.z, -10);
        assert.ok([...geo.attributes.position.array].every(Number.isFinite));
        const pos = geo.attributes.position;
        let lowPeak = 0;
        for (let i = 0; i < pos.count; i++)
            if (pos.getX(i) >= 5 && pos.getX(i) <= 7.5 && pos.getY(i) >= 5 && pos.getY(i) <= 7.5)
                lowPeak = Math.max(lowPeak, pos.getZ(i));
        assert.ok(Math.abs(lowPeak - (mode === 'raw' ? 10 : Math.sqrt(400 * 1000) * 0.025)) < 0.001);
        geo.dispose();
    }
});

import { layout } from '../src/model.js';
import { colourModel, drawOutlines } from '../src/viewer.js';
import { Mesh } from 'three';

test('weekly grouping, partial weeks and spacing respect the requested calendar', () => {
    const sunday = summarize(data, '1', 2024, '2024-01-08', 'Sunday');
    const model = layout(sunday, 'raw', { size: 4, gap: 1, weekly: true });
    assert.deepEqual(
        model.towers.map((t) => t.words),
        [400, 1600],
    );
    assert.equal(model.width, 19);
    assert.equal(model.depth, 14);
    assert.equal(model.towers[1].x, 10);
    const annual = summarize(data, '1', 2024, '2024-12-31', '1 January', '2024-01-06');
    assert.equal(annual.days.length, 366);
    assert.equal(annual.total, 400);
    assert.equal(annual.weeks, 53);
    assert.equal(layout(annual, 'raw', { weekly: true }).towers[0].words, 400);
});

test('inset text, gradients and flat-day outlines use the exported mesh', async () => {
    const summary = summarize(data, '1', 2024, '2024-03-01');
    const font = JSON.parse(fs.readFileSync('public/model-font.json'));
    const model = await generateModel(summary, 'Test', 'raw', font, { inset: true });
    const geo = new STLLoader().parse(model.buffer);
    geo.computeBoundingBox();
    assert.equal(geo.boundingBox.min.y, 0);
    const pos = geo.attributes.position;
    assert.ok(
        Array.from({ length: pos.count }, (_, i) => pos.getY(i)).some((y) => Math.abs(y - 0.65) < 0.001),
    );
    const mesh = new Mesh(geo);
    const fields = {};
    globalThis.document = {
        getElementById: (id) => (fields[id] ??= { parentElement: {}, previousElementSibling: {} }),
    };
    try {
        for (const [key, value] of Object.entries({
            first: '#000000',
            last: '#ffffff',
            'base-colour': '#ff0000',
            base: 'Separate colour',
        })) {
            document.getElementById(key).value = value;
        }
        for (const value of ['Bottom to top', 'Front to back', 'Solid']) {
            document.getElementById('gradient').value = value;
            colourModel(mesh, model);
            assert.ok(geo.attributes.color.array.every(Number.isFinite));
            assert.ok(
                geo.attributes.color.array.some((n, i) => i % 3 === 1 && n > 0) === (value !== 'Solid'),
            );
        }
        drawOutlines(mesh, model, [0, 1, 1]);
        assert.equal(mesh.children.length, 2);
        assert.equal(mesh.children[1].position.z, 0);
        drawOutlines(mesh, model, []);
        assert.equal(mesh.children.length, 0);
    } finally {
        delete globalThis.document;
    }
});

test('row direction and width are independent of tower height', () => {
    const summary = summarize(data, '1', 2024, '2024-01-08');
    const normal = layout(summary, 'sqrt');
    const reversed = layout(summary, 'sqrt', { size: 5, gap: 1, reverse: true });
    assert.equal(reversed.towers[0].y, 41);
    assert.equal(reversed.towers[6].y, 5);
    assert.deepEqual(
        normal.towers.map((t) => t.height),
        reversed.towers.map((t) => t.height),
    );
    assert.equal(layout(summary, 'raw', { weekly: true, reverse: true }).towers[0].y, 5);
});

test('date ends at the right margin and full-year lettering is shorter', async () => {
    const summary = summarize(data, '1', 2024, '2024-12-31');
    const font = JSON.parse(fs.readFileSync('public/model-font.json'));
    const lengths = [];
    for (const entireYear of [true, false]) {
        const result = await generateModel(summary, 'Test', 'raw', font, {
            size: 5,
            mmPerWord: 0.05,
            entireYear,
        });
        const geo = new STLLoader().parse(result.buffer);
        geo.computeBoundingBox();
        assert.equal(geo.boundingBox.max.z, 80);
        const pos = geo.attributes.position;
        const date = [];
        for (let i = 0; i < pos.count; i++) {
            if (pos.getY(i) < 0 && pos.getX(i) > result.width / 2) date.push(pos.getX(i));
        }
        assert.ok(Math.abs(Math.max(...date) - (result.width - 3)) < 0.01);
        lengths.push(Math.max(...date) - Math.min(...date));
        geo.dispose();
    }
    assert.ok(lengths[0] < lengths[1] / 2);
});

test('the same words produce the same millimetres across ranges and weekly totals', () => {
    const short = summarize(data, '1', 2024, '2024-01-01');
    const long = summarize(data, '1', 2024, '2024-01-08');
    assert.equal(layout(short, 'raw').towers[0].height, 10);
    assert.equal(layout(long, 'raw').towers[0].height, 10);
    assert.equal(layout(long, 'raw', { weekly: true }).towers[0].height, 50);
    assert.equal(layout(long, 'raw', { mmPerWord: 0.01 }).height, 26);
    const reference = { ...short, days: [{ ...short.days[0], words: 1000 }] };
    for (const mode of ['raw', 'sqrt']) assert.equal(layout(reference, mode).towers[0].height, 25);
    const counts = [0, 250, 1000, 4000].map((words) => ({ ...short.days[0], words }));
    const root = layout({ ...short, days: counts }, 'sqrt');
    assert.deepEqual(
        root.towers.map((t) => t.height),
        [0, 12.5, 25, 50],
    );
    assert.throws(() => layout(short, 'raw', { mmPerWord: 0 }), /positive/);
});

test('calendar months preserve leap day and omit nonexistent days', () => {
    const annual = summarize(data, 'all', 2024, '2024-12-31');
    const month = layout(annual, 'raw', { period: 'month' });
    assert.deepEqual([month.columns, month.rows, month.towers.length], [12, 31, 366]);
    assert.deepEqual(
        month.towers.slice(59, 61).map((t) => [t.column, t.row]),
        [
            [1, 28],
            [2, 0],
        ],
    );
    const totals = layout(annual, 'raw', { period: 'month', values: 'total' });
    assert.equal(totals.rows, 1);
    assert.deepEqual(
        totals.towers.slice(0, 2).map((t) => t.words),
        [2000, 50],
    );
    assert.equal(totals.towers[1].end, '2024-02-29');
    const line = layout(annual, 'raw', { period: 'day' });
    assert.deepEqual([line.columns, line.rows], [366, 1]);
});

test('zigzag preserves chronological plateaus, reverses only position and stops at today', () => {
    const summary = summarize(data, 'all', 2024, '2024-01-12', 'Monday', '2024-01-08');
    for (const reverse of [true, false]) {
        const options = { period: 'custom', customRows: 3, values: 'cumulative', zigzag: true, reverse };
        const { towers } = layout(summary, 'raw', options);
        const rows = [0, 1, 2, 2, 1, 0, 0, 1, 2, 2, 1, 0];
        assert.deepEqual(
            towers.map((t) => t.row),
            rows.map((r) => (reverse ? 2 - r : r)),
        );
        assert.deepEqual(
            towers.map((t) => t.words),
            [400, 400, 400, 400, 400, 400, 2000, 2000, 0, 0, 0, 0],
        );
        assert.equal(towers[7].daily, 0);
        assert.equal(towers[8].future, true);
    }
    assert.throws(() => layout(summary, 'raw', { period: 'custom', customRows: 1.5 }), /whole number/);
    assert.throws(() => layout(summary, 'raw', { period: 'day', gap: 2, fitWidth: 30 }), /more width/);
});

test('fitted STL includes the margins, gaps and base in its dimensions', async () => {
    const summary = summarize(data, 'all', 2024, '2024-12-31');
    const font = JSON.parse(fs.readFileSync('public/model-font.json'));
    for (const period of ['day', 'custom', 'month', 'week']) {
        const settings = {
            period,
            customRows: 19,
            values: 'cumulative',
            zigzag: true,
            fitWidth: 180,
            fitHeight: 50,
            gap: 0.1,
            inset: true,
            entireYear: true,
        };
        const result = await generateModel(summary, 'Test', 'sqrt', font, settings);
        const geo = new STLLoader().parse(result.buffer);
        geo.computeBoundingBox();
        const { min, max } = geo.boundingBox;
        assert.equal(max.x - min.x, 180);
        assert.equal(max.z - min.z, 60);
        assert.ok(Math.abs(max.y - min.y - result.depth) < 0.001);
        assert.ok(Math.abs(result.towers[0].height - 50 * Math.sqrt(400 / 2050)) < 0.001);
        geo.dispose();
    }
});

test('horizontal zigzag turns at row ends and keeps the preset footprint', () => {
    const summary = summarize(data, '1', 2024, '2024-01-11');
    for (const reverse of [false, true]) {
        const model = layout(summary, 'raw', {
            period: 'custom',
            customRows: 3,
            values: 'cumulative',
            across: true,
            reverse,
        });
        assert.deepEqual([model.columns, model.rows], [4, 3]);
        assert.deepEqual(
            model.towers.map((t) => t.column),
            [0, 1, 2, 3, 3, 2, 1, 0, 0, 1, 2],
        );
        assert.deepEqual(
            model.towers.map((t) => t.row),
            [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2].map((row) => (reverse ? 2 - row : row)),
        );
        assert.equal(model.towers[6].words, 2000);
    }
});

import { sampleData } from '../src/data.js';
const stairs = { period: 'monthlyRows', values: 'cumulative', mmPerWord: 0.001 };
test('calendar months fill equal spans and turn at the edges, including leap years', () => {
    for (const year of [2024, 2026]) {
        const s = summarize(
            { tallies: [{ date: year + '-01-01', count: 1000 }] },
            'all',
            year,
            year + '-12-31',
            'Monday',
            year + '-02-15',
        );
        for (const gap of [0, 0.4]) {
            const m = layout(s, 'raw', { ...stairs, entireYear: true, gap, fitWidth: gap ? 120 : null });
            assert.equal(m.rows, 12);
            assert.ok(Math.abs(m.width - (gap ? 120 : 87.5)) < 1e-8);
            assert.ok(m.towers.every((t) => t.height === 1));
            for (let i = 0; i < 12; i++) {
                const row = m.towers.filter((t) => t.row === i);
                assert.equal(row.length, new Date(Date.UTC(year, i + 1, 0)).getUTCDate());
                if (i % 2) row.reverse();
                assert.equal(row[0].x, 5);
                assert.ok(Math.abs(row.at(-1).x + row.at(-1).width - (m.width - 5)) < 1e-8);
                row.slice(1).forEach((t, j) =>
                    assert.ok(Math.abs(t.x - row[j].x - row[j].width - gap) < 1e-8),
                );
            }
        }
    }
});
test('partial February keeps the same day positions as a complete year', () => {
    const partial = layout(summarize(data, '1', 2024, '2024-02-15'), 'raw', stairs);
    const full = layout(summarize(data, '1', 2024, '2024-12-31'), 'raw', stairs);
    assert.equal(partial.rows, 2);
    assert.deepEqual(partial.towers, full.towers.slice(0, 46));
    assert.equal(partial.towers.at(-1).column, 14);
});
test('staircase STL reaches its peak at the back left', async () => {
    const s = summarize(sampleData(), 'all', 2026, '2026-12-31');
    const m = await generateModel(s, 'Test', 'raw', JSON.parse(fs.readFileSync('public/model-font.json')), {
        ...stairs,
        entireYear: true,
    });
    const geo = new STLLoader().parse(m.buffer);
    const pos = geo.attributes.position;
    assert.ok(pos.array.every(Number.isFinite));
    assert.ok(
        Array.from({ length: pos.count }, (_, i) => i).some(
            (i) => pos.getX(i) === 5 && pos.getY(i) === 35 && Math.abs(pos.getZ(i) - s.total / 1000) < 0.001,
        ),
    );
    geo.dispose();
});

import { arGeometry } from '../src/ar.js';
test('AR uses metres, places the base on the floor and preserves the STL and finishes', async () => {
    const s = summarize(data, '1', 2024, '2024-01-08');
    const m = await generateModel(s, 'Test', 'raw', JSON.parse(fs.readFileSync('public/model-font.json')));
    const original = m.buffer.slice(0);
    for (const gradient of ['Solid', 'Bottom to top', 'Front to back']) {
        const geo = arGeometry(m.buffer, m, { gradient, separate: true });
        geo.computeBoundingBox();
        const { min, max } = geo.boundingBox;
        assert.ok(Math.abs(min.y) < 1e-8);
        assert.ok(Math.abs(max.y - m.height / 1000) < 1e-7);
        assert.ok(Math.abs(max.x - min.x - m.width / 1000) < 1e-7);
        assert.ok(Math.abs(max.z - min.z - m.printDepth / 1000) < 1e-7);
        const { uv, position } = geo.attributes;
        for (let i = 0; i < position.count; i++) {
            if (position.getY(i) < 0.00999) assert.equal(uv.getX(i), 0.875);
            if (position.getY(i) > 0.01001) {
                const fraction =
                    gradient === 'Solid'
                        ? 0
                        : gradient === 'Bottom to top'
                          ? (position.getY(i) * 1000 - 10) / (m.height - 10)
                          : 0.5 - (position.getZ(i) * 1000) / m.depth;
                assert.ok(Math.abs(uv.getX(i) - (32.5 + 255 * fraction) / 512) < 1e-6);
            }
        }
        geo.dispose();
    }
    assert.deepEqual(m.buffer, original);
});
