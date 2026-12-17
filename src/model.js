import * as THREE from 'three';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import init from 'manifold-3d';

let engine;
export function startEngine(options) {
    engine ??= init(options).then((module) => {
        module.setup();
        return module;
    });
    return engine;
}

function position(day, index, period, rows) {
    if (period === 'week') return { column: day.week, row: day.day };
    if (period === 'month' || period === 'monthlyRows') {
        return { column: Number(day.date.slice(5, 7)) - 1, row: Number(day.date.slice(8)) - 1 };
    }
    return { column: Math.floor(index / rows), row: index % rows };
}

export function layout(summary, scale, settings = {}) {
    const {
        period = 'week',
        customRows = 19,
        values = settings.weekly ? 'total' : 'daily',
        reverse = false,
        zigzag = false,
        across = false,
        gap = 0,
        mmPerWord = 0.025,
        fitWidth,
        fitHeight,
    } = settings;
    const groupSize = { day: 1, week: 7, month: 31, monthlyRows: 31, custom: customRows }[period];
    if (!Number.isInteger(groupSize) || groupSize < 1 || groupSize > 366) {
        throw Error('Choose a whole number of rows from 1 to 366.');
    }
    const monthlyRows = period === 'monthlyRows' && values !== 'total';
    const months = Number(summary.end.slice(5, 7));
    const rows = monthlyRows ? months : values === 'total' ? 1 : groupSize;
    const cells = [];
    let running = 0;
    // Accumulate chronologically before applying the physical direction.
    for (const [index, day] of summary.days.entries()) {
        const { column, row } = position(day, index, period, groupSize);
        running += day.words;
        if (values === 'total' && cells[column]) {
            cells[column].words += day.words;
            cells[column].end = day.date;
            continue;
        }
        const backwards = reverse !== (zigzag && column % 2 === 1);
        const physicalRow = values === 'total' ? 0 : backwards ? rows - 1 - row : row;
        const carry = values === 'cumulative' && (!day.future || settings.entireYear);
        const words = carry ? running : day.words;
        cells.push({
            column,
            row: physicalRow,
            date: day.date,
            end: day.date,
            words,
            daily: day.words,
            future: day.future,
            logged: day.logged,
        });
    }
    const columns = monthlyRows ? 31 : cells.at(-1).column + 1;
    // Keep the preset footprint and lay dates along a continuous horizontal path.
    if (!monthlyRows && across && rows > 1) {
        for (const [index, cell] of cells.entries()) {
            const row = Math.floor(index / columns);
            const offset = index % columns;
            cell.row = reverse ? rows - 1 - row : row;
            cell.column = row % 2 === 0 ? offset : columns - 1 - offset;
        }
    }
    const size = fitWidth == null ? (settings.size ?? 2.5) : (fitWidth - 10 - (columns - 1) * gap) / columns;
    if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(gap) || gap < 0) {
        throw Error('Allow more width for the 10 mm of margins and the gaps between towers.');
    }
    const pitch = size + gap;
    const width = 10 + columns * pitch - gap;
    const depth = 10 + rows * pitch - gap;
    const peak = Math.max(...cells.map((cell) => cell.words));
    const curve = (words) => (scale === 'sqrt' ? Math.sqrt(words * 1000) : words);
    const factor = fitHeight == null ? mmPerWord : fitHeight / curve(peak || 1);
    if (!Number.isFinite(factor) || factor <= 0) throw Error('Enter a positive tower height.');
    const towers = cells.map((cell) => {
        const height = curve(cell.words) * factor;
        if (!monthlyRows) {
            return { ...cell, width: size, x: 5 + cell.column * pitch, y: 5 + cell.row * pitch, height };
        }
        // A full calendar month occupies exactly the same span as 31 nominal towers.
        const month = cell.column;
        const days = new Date(Date.UTC(Number(cell.date.slice(0, 4)), month + 1, 0)).getUTCDate();
        const day = Number(cell.date.slice(8)) - 1;
        const column = month % 2 ? days - 1 - day : day;
        const row = reverse ? months - 1 - month : month;
        const step = (width - 10 + gap) / days;
        return {
            ...cell,
            column,
            row,
            days,
            width: step - gap,
            x: 5 + column * step,
            y: 5 + row * pitch,
            height,
        };
    });
    return {
        monthlyRows,
        width,
        depth,
        size,
        towers,
        rows,
        columns,
        values,
        peak,
        height: 10 + curve(peak) * factor,
    };
}

export async function generateModel(summary, title, scale, fontData, settings = {}) {
    const { Manifold, CrossSection } = await startEngine();
    const model = layout(summary, scale, settings);
    const { width, depth, size, towers } = model;
    const font = new FontLoader().parse(fontData);
    const resources = [];
    function keep(value) {
        resources.push(value);
        return value;
    }
    function block(dimensions, position) {
        return keep(keep(Manifold.cube(dimensions)).translate(position));
    }
    function lettering(text, left, right, alignRight = false) {
        const paths = font.generateShapes(text, 5).flatMap((shape) => {
            const { shape: outline, holes } = shape.extractPoints(5);
            return [outline, ...holes];
        });
        if (!paths.length) return [];
        const bounds = new THREE.Box2().setFromPoints(paths.flat());
        const extent = bounds.getSize(new THREE.Vector2());
        const factor = Math.min((right - left) / extent.x, 4.2 / extent.y, 1);
        const origin = alignRight ? right - extent.x * factor : left;
        const contours = paths.map((path) =>
            path.map((p) => [
                origin + (p.x - bounds.min.x) * factor,
                -5 + (p.y - bounds.min.y - extent.y / 2) * factor,
            ]),
        );
        const section = keep(CrossSection.ofPolygons(contours, 'EvenOdd'));
        const letters = keep(keep(section.extrude(0.8)).rotate([90, 0, 0]));
        return [keep(letters.translate([0, settings.inset ? 0.65 : 0.15, 0]))];
    }
    try {
        const parts = [block([width, depth, 10], [0, 0, -10])];
        for (const { x, y, height, width: towerWidth } of towers) {
            if (height) parts.push(block([towerWidth, size, height + 0.1], [x, y, -0.1]));
        }
        const base = keep(Manifold.union(parts));
        const date = settings.entireYear
            ? summary.end.slice(0, 4)
            : 'as of ' + summary.end.replaceAll('-', '.');
        const labels = [
            ...lettering(title, 5, width * 0.54),
            ...lettering(date, width * 0.59, width - 3, true),
        ];
        const text = keep(Manifold.union(labels));
        const solid = keep(settings.inset ? base.subtract(text) : base.add(text));
        const mesh = solid.getMesh();
        if (!mesh.triVerts.length) throw Error('Could not build this skyline.');
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(mesh.vertProperties, 3));
        geometry.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
        const object = new THREE.Mesh(geometry);
        const stl = new STLExporter().parse(object, { binary: true });
        geometry.dispose();
        object.material.dispose();
        return {
            ...model,
            printDepth: depth + (settings.inset ? 0 : 0.65),
            buffer: stl.buffer,
            triangles: stl.getUint32(80, true),
        };
    } finally {
        for (const item of resources.reverse()) item.delete();
    }
}
