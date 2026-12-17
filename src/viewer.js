import * as THREE from 'three';

const field = (id) => document.getElementById(id);

export function readFinish() {
    return {
        gradient: field('gradient').value,
        separate: field('base').value !== 'Match towers',
        start: new THREE.Color(field('first').value),
        end: new THREE.Color(field('last').value),
        base: new THREE.Color(field('base-colour').value),
    };
}

export function colourModel(mesh, model) {
    const gradient = field('gradient').value;
    const separate = field('base').value !== 'Match towers';
    field('last').parentElement.hidden = gradient === 'Solid';
    field('base-colour').parentElement.hidden = !separate;
    field('first').previousElementSibling.textContent =
        gradient === 'Solid' ? 'Tower colour' : 'Start colour';
    if (!mesh) return;
    const finish = readFinish();
    const colour = new THREE.Color();
    const positions = mesh.geometry.attributes.position;
    const attribute =
        mesh.geometry.getAttribute('color') ??
        new THREE.BufferAttribute(new Float32Array(positions.count * 3), 3);
    const colours = attribute.array;
    eachColour(mesh.geometry, model, finish, (j, amount, onBase) => {
        colour.copy(finish.start).lerp(finish.end, amount);
        (onBase ? finish.base : colour).toArray(colours, j * 3);
    });
    attribute.needsUpdate = true;
    mesh.geometry.setAttribute('color', attribute);
}

export function eachColour(geometry, model, { gradient, separate }, visit) {
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i += 3) {
        const onBase =
            separate && Math.max(positions.getZ(i), positions.getZ(i + 1), positions.getZ(i + 2)) <= 0;
        for (let j = i; j < i + 3; j++) {
            let amount = 0;
            if (gradient === 'Bottom to top')
                amount = separate
                    ? positions.getZ(j) / Math.max(0.01, model.height - 10)
                    : (positions.getZ(j) + 10) / model.height;
            if (gradient === 'Front to back') amount = positions.getY(j) / model.depth;
            visit(j, THREE.MathUtils.clamp(amount, 0, 1), onBase);
        }
    }
}

export function drawOutlines(mesh, model, indices) {
    if (!mesh) return;
    for (const line of [...mesh.children]) {
        mesh.remove(line);
        line.geometry.dispose();
        line.material.dispose();
    }
    for (const index of new Set(indices)) {
        const tower = model.towers[index];
        if (!tower) continue;
        const box = new THREE.BoxGeometry(tower.width, model.size, tower.height || 0.02);
        const edges = new THREE.EdgesGeometry(box);
        box.dispose();
        const line = new THREE.LineSegments(
            edges,
            new THREE.LineBasicMaterial({
                color: 0x292057,
                depthTest: false,
                transparent: true,
            }),
        );
        line.position.set(tower.x + tower.width / 2, tower.y + model.size / 2, tower.height / 2);
        mesh.add(line);
    }
}
