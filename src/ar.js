import * as THREE from 'three';
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { eachColour } from './viewer.js';

// Keep the gradient and the base swatch on one horizontal strip. Padding
// prevents texture filtering at the ends from blending the two finishes.
export function arGeometry(buffer, model, finish) {
    const geometry = new STLLoader().parse(buffer);
    const uv = new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2);
    eachColour(geometry, model, finish, (index, amount, base) => {
        uv.setXY(index, base ? 0.875 : (32.5 + amount * 255) / 512, 0.5);
    });
    geometry.setAttribute('uv', uv);
    // STL is Z-up in millimetres. Quick Look is Y-up in metres.
    geometry.translate(-model.width / 2, -model.depth / 2, 10);
    geometry.rotateX(-Math.PI / 2);
    geometry.scale(0.001, 0.001, 0.001);
    return geometry;
}

function finishTexture({ start, end, base }) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    const colour = new THREE.Color();
    for (let x = 0; x < canvas.width; x++) {
        colour.copy(start).lerp(end, THREE.MathUtils.clamp((x - 32) / 255, 0, 1));
        ctx.fillStyle = '#' + (x >= 384 ? base : colour).getHexString();
        ctx.fillRect(x, 0, 1, canvas.height);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

export async function makeUSDZ(buffer, model, finish) {
    const geometry = arGeometry(buffer, model, finish);
    const map = finishTexture(finish);
    const material = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0.05 });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(geometry, material));
    try {
        const bytes = await new USDZExporter().parseAsync(scene, { quickLookCompatible: true });
        return new Blob([bytes], { type: 'model/vnd.usdz+zip' });
    } finally {
        geometry.dispose();
        material.dispose();
        map.dispose();
    }
}
