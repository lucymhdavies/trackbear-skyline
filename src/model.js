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

export function layout(
    summary,
    scale,
    { size = 2.5, gap = 0, weekly = false, reverse = false, mmPerWord = 0.025 } = {},
) {
    const pitch = size + gap;
    const width = 10 + summary.weeks * pitch - gap;
    const depth = 10 + (weekly ? 1 : 7) * pitch - gap;
    const cells = weekly
        ? Array.from({ length: summary.weeks }, (_, week) => ({ week, day: 0, words: 0 }))
        : summary.days;
    if (weekly) {
        for (const day of summary.days) cells[day.week].words += day.words;
    }
    if (!Number.isFinite(mmPerWord) || mmPerWord <= 0) throw Error('Enter a positive height ratio.');
    const towers = cells.map(({ week, day, words }) => {
        // Both curves intersect at the 1,000-word reference height.
        const height = mmPerWord * (scale === 'sqrt' ? Math.sqrt(words * 1000) : words);
        const row = reverse && !weekly ? 6 - day : day;
        return { x: 5 + week * pitch, y: 5 + row * pitch, height, words };
    });
    return {
        width,
        depth,
        size,
        towers,
        weekly,
        height: 10 + Math.max(0, ...towers.map((tower) => tower.height)),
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
        for (const { x, y, height } of towers) {
            if (height) parts.push(block([size, size, height + 0.1], [x, y, -0.1]));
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
