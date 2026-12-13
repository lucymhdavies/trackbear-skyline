import wasmURL from 'manifold-3d/manifold.wasm?url';
import { readExport } from './data.js';
import { generateModel, startEngine } from './model.js';
startEngine({ locateFile: () => wasmURL });
self.onmessage = async ({ data }) => {
    try {
        const result =
            data.kind === 'import'
                ? readExport(data.bytes, data.name)
                : await generateModel(data.summary, data.title, data.scale, data.font, data.settings);
        self.postMessage({ id: data.id, result }, result.buffer ? [result.buffer] : []);
    } catch (e) {
        self.postMessage({ id: data.id, error: e.message });
    }
};
