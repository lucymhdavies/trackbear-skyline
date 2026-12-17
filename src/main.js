import { setupAR, setupFullscreen } from './preview.js';
import { colourModel, drawOutlines } from './viewer.js';
import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { sampleData, summarize } from './data.js';
const $ = (id) => document.getElementById(id),
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let seq = 0;
const jobs = new Map();
worker.onmessage = ({ data }) => {
    const j = jobs.get(data.id);
    if (j) {
        jobs.delete(data.id);
        data.error ? j.reject(Error(data.error)) : j.resolve(data.result);
    }
};
worker.onerror = () => {
    for (const j of jobs.values())
        j.reject(Error('The model generator stopped. Please refresh and try again.'));
    jobs.clear();
};
function job(data) {
    return new Promise((resolve, reject) => {
        const id = ++seq;
        jobs.set(id, { resolve, reject });
        worker.postMessage({ ...data, id }, data.bytes ? [data.bytes] : []);
    });
}
let data = sampleData(),
    isSample = true,
    summary,
    stlBuffer,
    revision = 0,
    timer,
    mesh,
    downloadURL,
    renderer,
    camera,
    controls,
    scene;
const invalidateAR = setupAR(() => ({ buffer: stlBuffer, model }));
const today = new Date().toLocaleDateString('en-CA');
const fontPromise = fetch('./model-font.json').then((r) => {
    if (!r.ok) throw Error('The model font could not load. Please refresh.');
    return r.json();
});
try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor(0xffffff, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    $('viewport').prepend(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Interactive preview of the downloadable STL model');
    renderer.domElement.setAttribute('role', 'img');
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb1afd0, 2.7));
    const light = new THREE.DirectionalLight(0xffffff, 3.2);
    light.position.set(-35, -60, 110);
    scene.add(light);
    const fill = new THREE.DirectionalLight(0xffffff, 1);
    fill.position.set(70, 50, 40);
    scene.add(fill);
    camera = new THREE.PerspectiveCamera(32, 1, 0.1, 1500);
    camera.up.set(0, 0, 1);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minDistance = 25;
    controls.maxDistance = 500;
    controls.maxPolarAngle = Math.PI * 0.88;
    new ResizeObserver(() => {
        const { width, height } = $('viewport').getBoundingClientRect();
        if (!width || !height) return;
        const oldDistance = model && framingDistance();
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        if (model) {
            const distance = framingDistance();
            camera.position
                .sub(controls.target)
                .multiplyScalar(distance / oldDistance)
                .add(controls.target);
            controls.maxDistance = distance * 6;
            camera.far = distance * 12;
            controls.update();
        }
        camera.updateProjectionMatrix();
    }).observe($('viewport'));
    setupFullscreen();
    renderer.setAnimationLoop(() => {
        controls.update();
        renderer.render(scene, camera);
    });
} catch (e) {
    showError('3D preview needs WebGL in your browser. You can still generate and download an STL.');
}
function framingDistance() {
    const { width, depth, height } = model;
    return Math.max(((width + depth * 0.2) * 1.95) / camera.aspect, 2.2 * height + 1.65 * depth);
}
function reset() {
    if (!camera || !model) return;
    const { width, depth, height } = model;
    const distance = framingDistance();
    camera.far = distance * 12;
    camera.updateProjectionMatrix();
    controls.maxDistance = distance * 6;
    camera.position.set(width * 0.65, depth / 2 - distance * 0.86, height / 2 - 10 + distance * 0.55);
    controls.target.set(width / 2, depth / 2, height / 2 - 10);
    controls.update();
}
$('reset').onclick = reset;
function showError(message) {
    $('error').textContent = message;
    $('error').hidden = false;
}
function clearError() {
    if (!scene)
        showError('3D preview needs WebGL in your browser. You can still generate and download an STL.');
    else $('error').hidden = true;
}
function options() {
    if (!preferences.range) $('range').value = isSample ? 'Entire year' : 'So far this year';
    $('project').replaceChildren();
    for (const p of data.projects) {
        $('project').add(new Option(p.title, p.id));
    }
    if (data.projects.length > 1) $('project').add(new Option('All projects', 'all'));
    projectChanged();
}
function projectChanged() {
    pinned.clear();
    const p = data.projects.find((p) => p.id === $('project').value);
    $('title').value = p ? p.title.slice(0, 36) : 'All writing';
    const years = [
        ...new Set(
            data.tallies
                .filter((t) => $('project').value === 'all' || t.workId === $('project').value)
                .map((t) => t.date.slice(0, 4)),
        ),
    ]
        .sort()
        .reverse();
    $('year').replaceChildren(...years.map((y) => new Option(y, y)));
    const current = String(new Date().getFullYear());
    if (years.includes(current)) $('year').value = current;
    setCutoff();
    update(true);
}
let model, hovered;
const pinned = new Set();
function setCutoff() {
    const year = $('year').value;
    const last = year + '-12-31';
    const cutoff = $('cutoff');
    cutoff.min = year + '-01-01';
    cutoff.max = last < today ? last : today;
    $('custom').hidden = $('range').value !== 'Custom';
    if (!$('custom').hidden) cutoff.value = preferences.dates?.[year] || cutoff.max;
    if ($('range').value === 'Entire year') cutoff.value = last;
    else if ($('custom').hidden || !cutoff.value || !cutoff.validity.valid) cutoff.value = cutoff.max;
}
function highlight() {
    const mode = $('outlines').value;
    const indices = [];
    for (const [index, tower] of model.towers.entries()) {
        if (
            (mode === 'Always' && pinned.has(tower.date)) ||
            (mode === 'On chart hover' && hovered === tower.date)
        ) {
            indices.push(index);
        }
    }
    drawOutlines(mesh, model, indices);
}
function renderCalendar() {
    const chart = $('calendar');
    chart.replaceChildren();
    hovered = null;
    const always = $('outlines').value === 'Always';
    const total = model.values === 'total';
    const cumulative = model.values === 'cumulative';
    $('chart-title').textContent = total ? 'COLUMN TOTALS' : 'THE DAYS THAT BUILT IT';
    $('hint').textContent =
        (always ? 'Select to pin or remove outlines. ' : '') +
        (model.rows > 1 ? 'Viewed from above · front edge at bottom' : '');
    $('day-detail').textContent = total
        ? 'Select a column to see its total'
        : 'Select a day to see its words';
    chart.style.setProperty('--columns', model.columns);
    chart.style.setProperty('--rows', model.rows);
    const monthRows = new Map();
    for (const tower of model.towers) {
        const button = document.createElement('button');
        button.type = 'button';
        button.style.gridColumn = tower.column + 1;
        let parent = chart;
        if (model.monthlyRows) {
            if (!monthRows.has(tower.row)) {
                const row = document.createElement('div');
                row.className = 'month-row';
                row.style.gridRow = model.rows - tower.row;
                row.style.gridTemplateColumns = 'repeat(' + tower.days + ', minmax(0, 1fr))';
                chart.append(row);
                monthRows.set(tower.row, row);
            }
            parent = monthRows.get(tower.row);
        } else {
            button.style.gridRow = model.rows - tower.row;
        }
        const range = tower.date === tower.end ? tower.date : tower.date + ' – ' + tower.end;
        let detail = tower.words.toLocaleString() + ' words';
        if (cumulative)
            detail =
                tower.daily.toLocaleString() +
                ' words that day · ' +
                tower.words.toLocaleString() +
                ' to date';
        if (model.values === 'daily' && !tower.logged) detail += ' · no entry';
        if (tower.future)
            detail = cumulative ? tower.words.toLocaleString() + ' carried forward' : 'Future date';
        button.title = range + ' · ' + detail;
        button.setAttribute('aria-label', button.title);
        if (always) button.setAttribute('aria-pressed', pinned.has(tower.date));
        if (tower.future) button.className = 'future';
        if (tower.words)
            button.style.background =
                'rgba(104,97,245,' + (0.22 + 0.78 * Math.sqrt(tower.words / model.peak)) + ')';
        function inspect() {
            hovered = tower.date;
            $('day-detail').textContent = button.title;
            if (!always) highlight();
        }
        function clear() {
            if (hovered === tower.date) {
                hovered = null;
                if (!always) highlight();
            }
        }
        button.onmouseenter = button.onfocus = inspect;
        button.onmouseleave = button.onblur = clear;
        button.onclick = () => {
            inspect();
            if (!always) return;
            if (pinned.has(tower.date)) pinned.delete(tower.date);
            else pinned.add(tower.date);
            button.setAttribute('aria-pressed', pinned.has(tower.date));
            highlight();
        };
        parent.append(button);
    }
    highlight();
}

function readSettings() {
    const period = $('period-type').value;
    const values = $('values').value;
    const customRows = $('rows').valueAsNumber;
    const direction = $('direction').value;
    const fitWidth = $('width-mode').value === 'fit';
    const fitHeight = $('height-mode').value === 'fit';
    const single = period === 'day' || values === 'total' || (period === 'custom' && customRows === 1);
    const monthly = period === 'monthlyRows';
    $('month-start').parentElement.hidden = !monthly || single;
    $('direction').parentElement.hidden = single || monthly;
    $('size').previousElementSibling.textContent =
        monthly && !single ? '31-day month tower width (mm)' : 'Tower width (mm)';
    $('values').querySelector('[value="total"]').textContent = monthly ? 'Monthly total' : 'Column total';
    const across = !monthly && !single && direction.startsWith('across');
    $('order-help').hidden = !across;
    $('alignment').parentElement.hidden = period !== 'week';
    $('rows').parentElement.hidden = period !== 'custom';
    $('size').parentElement.hidden = fitWidth;
    $('fit-width').parentElement.hidden = !fitWidth;
    $('reference-height').parentElement.hidden = fitHeight;
    $('fit-height').parentElement.hidden = !fitHeight;
    if ((!fitWidth && !$('size').validity.valid) || !$('gap').validity.valid) {
        throw Error('Use a positive width and a non-negative gap in 0.1 mm steps.');
    }
    return {
        period,
        values,
        customRows,
        size: $('size').valueAsNumber,
        gap: $('gap').valueAsNumber,
        fitWidth: fitWidth ? $('fit-width').valueAsNumber : null,
        fitHeight: fitHeight ? $('fit-height').valueAsNumber : null,
        mmPerWord: $('reference-height').valueAsNumber / 1000,
        reverse: monthly ? $('month-start').value === 'back' : direction.endsWith('back'),
        zigzag: direction.startsWith('snake'),
        across,
        inset: $('letters').value === 'Inset',
        entireYear: $('range').value === 'Entire year',
    };
}
async function update(reframe = false) {
    const version = ++revision;
    clearTimeout(timer);
    stlBuffer = null;
    $('download').disabled = true;
    invalidateAR();
    clearError();
    try {
        if (!$('cutoff').value) throw Error('Choose a cutoff date.');
        if (!$('custom').hidden && !$('cutoff').validity.valid)
            throw Error('Choose a date in the selected year through today.');
        const settings = readSettings();
        if (!$('title').value.trim()) throw Error('Give your skyline a title.');
        const next = summarize(
            data,
            $('project').value,
            Number($('year').value),
            $('cutoff').value,
            $('alignment').value,
            isSample && settings.entireYear ? $('cutoff').value : today,
        );
        const scale = document.querySelector('[name=scale]:checked').value,
            title = $('title').value.trim();
        $('loading').hidden = false;
        $('loading').textContent = 'Building your skyline…';
        $('file-meta').textContent = 'Preparing your model…';
        const font = await fontPromise;
        if (version !== revision) return;
        const result = await job({ kind: 'generate', summary: next, title, scale, font, settings });
        if (version !== revision) return;
        // Keep the same zoom and pan relative to the centre when the footprint changes.
        if (camera && model && !reframe) {
            const shift = new THREE.Vector3(
                (result.width - model.width) / 2,
                (result.depth - model.depth) / 2,
                0,
            );
            camera.position.add(shift);
            controls.target.add(shift);
        }
        reframe ||= !model;
        summary = next;
        model = result;
        $('caption').textContent = model.monthlyRows
            ? model.rows + (model.rows === 1 ? ' MONTH · ' : ' MONTHS · ') + model.towers.length + ' DAYS'
            : model.columns +
              (model.columns === 1 ? ' COLUMN × ' : ' COLUMNS × ') +
              model.rows +
              (model.rows === 1 ? ' ROW · ' : ' ROWS · ') +
              Number(model.size.toFixed(3)) +
              ' MM TOWERS';
        $('model-heading').textContent = title;
        $('period').textContent = settings.entireYear
            ? $('year').value
            : `1 Jan – ${new Date(summary.end + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
        $('total').textContent = summary.total.toLocaleString();
        $('active').textContent = summary.active;
        $('streak').textContent = summary.longest;
        $('peak').textContent = `Peak: ${model.peak.toLocaleString()} words`;
        const exampleHeight = settings.mmPerWord * (scale === 'sqrt' ? 2000 : 4000);
        $('height-note').textContent = '4,000 words = ' + Number(exampleHeight.toPrecision(10)) + ' mm';
        $('scale-help').textContent =
            scale === 'raw'
                ? 'Twice the words, twice the height.'
                : 'Four times the words, twice the height.';
        stlBuffer = result.buffer;
        if (scene) {
            const geo = new STLLoader().parse(stlBuffer);
            if (mesh) {
                drawOutlines(mesh, model, []);
                scene.remove(mesh);
                mesh.geometry.dispose();
                mesh.material.dispose();
            }
            mesh = new THREE.Mesh(
                geo,
                new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 }),
            );
            scene.add(mesh);
            colourModel(mesh, model);
            if (reframe) reset();
        }
        renderCalendar();
        const dimensions = [model.width, model.printDepth, model.height]
            .map((n) => Number(n.toFixed(2)))
            .join(' × ');
        $('loading').hidden = true;
        $('download').disabled = false;
        $('preview-size').textContent = dimensions + ' mm';
        invalidateAR();
        $('file-meta').textContent =
            `${dimensions} mm · ${(stlBuffer.byteLength / 1e6).toFixed(2)} MB · ${result.triangles.toLocaleString()} triangles`;
    } catch (e) {
        if (version !== revision) return;
        showError(e.message);
        $('loading').hidden = true;
        $('file-meta').textContent = 'Check the settings above.';
        if (mesh) {
            drawOutlines(mesh, model, []);
            scene.remove(mesh);
            mesh.geometry.dispose();
            mesh.material.dispose();
            mesh = null;
        }
    }
}
async function importFile(file) {
    if (!file) return;
    clearError();
    if (file.size > 20_000_000) {
        showError('Please choose an export smaller than 20 MB.');
        return;
    }
    $('source').textContent = 'Reading your export…';
    try {
        const bytes = await file.arrayBuffer();
        const imported = await job({ kind: 'import', bytes, name: file.name });
        data = imported;
        isSample = false;
        $('source').textContent = file.name;
        $('sample-badge').hidden = true;
        options();
    } catch (e) {
        showError(e.message);
        $('source').textContent = isSample ? 'Exploring sample data' : 'Previous export retained';
    }
    $('file').value = '';
}
$('file').onchange = (e) => importFile(e.target.files[0]);
$('drop').ondragover = (e) => {
    e.preventDefault();
    $('drop').classList.add('drag');
};
$('drop').ondragleave = () => $('drop').classList.remove('drag');
$('drop').ondrop = (e) => {
    e.preventDefault();
    $('drop').classList.remove('drag');
    importFile(e.dataTransfer.files[0]);
};
$('project').onchange = projectChanged;
$('year').onchange = () => {
    setCutoff();
    update(true);
};
$('cutoff').onchange = () => update(true);
$('title').oninput = () => {
    ++revision;
    $('download').disabled = true;
    invalidateAR();
    clearTimeout(timer);
    timer = setTimeout(() => update(), 300);
};
for (const radio of document.querySelectorAll('[name=scale]'))
    radio.onchange = () => {
        update(true);
    };
for (const id of [
    'period-type',
    'month-start',
    'values',
    'alignment',
    'letters',
    'direction',
    'width-mode',
    'height-mode',
]) {
    $(id).onchange = () => update(id !== 'letters' && id !== 'direction');
}
for (const id of ['gap', 'size', 'reference-height', 'fit-width', 'fit-height', 'rows'])
    $(id).oninput = () => {
        ++revision;
        $('download').disabled = true;
        invalidateAR();
        clearTimeout(timer);
        timer = setTimeout(
            () => update(id !== 'size' && (id !== 'gap' || $('width-mode').value === 'fit')),
            300,
        );
    };
$('range').onchange = () => {
    setCutoff();
    update(true);
};
$('outlines').onchange = () => {
    if (summary) renderCalendar();
};
for (const id of ['gradient', 'base', 'first', 'last', 'base-colour']) {
    $(id).oninput = () => {
        colourModel(mesh, model);
        invalidateAR();
    };
}
const preferenceKey = 'writing-skyline.preferences.v1';
const preferences = {};
try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (saved && typeof saved === 'object') Object.assign(preferences, saved);
} catch {
    /* Storage may be disabled. */
}

function savePreference(key, value) {
    savePreferences({ [key]: value });
}
function savePreferences(changes) {
    Object.assign(preferences, changes);
    try {
        localStorage.setItem(preferenceKey, JSON.stringify(preferences));
    } catch {
        /* Continue using the current session settings. */
    }
}

// Previous versions stored the shared scale in millimetres per word.
const previousHeight = Number(preferences['mm-per-word']) * 1000;
if (!preferences['reference-height'] && previousHeight > 0 && Number.isFinite(previousHeight)) {
    preferences['reference-height'] = String(Number(previousHeight.toPrecision(12)));
}

if (!preferences.values && preferences.view === 'Week') preferences.values = 'total';
for (const key of [
    'range',
    'period-type',
    'month-start',
    'rows',
    'values',
    'width-mode',
    'height-mode',
    'fit-width',
    'fit-height',
    'alignment',
    'direction',
    'size',
    'gap',
    'reference-height',
    'letters',
    'outlines',
    'gradient',
    'base',
    'first',
    'last',
    'base-colour',
]) {
    const input = $(key);
    const initial = input.value;
    if (
        typeof preferences[key] === 'string' &&
        (input.type !== 'number' || key === 'gap' || Number(preferences[key]) > 0)
    )
        input.value = preferences[key];
    if (!input.value || !input.validity.valid) input.value = initial;
    input.addEventListener('input', () => {
        if (input.validity.valid && (input.type !== 'number' || key === 'gap' || input.valueAsNumber > 0))
            savePreference(key, input.value);
    });
}
for (const radio of document.querySelectorAll('[name=scale]')) {
    if (preferences.scale === radio.value) radio.checked = true;
    radio.addEventListener('change', () => savePreference('scale', radio.value));
}
$('cutoff').addEventListener('change', () => {
    if ($('cutoff').value && $('cutoff').validity.valid) {
        savePreference('dates', { ...preferences.dates, [$('year').value]: $('cutoff').value });
    }
});
colourModel();
function applyPreset(scale, calendar, height) {
    const preset = {
        ...calendar,
        'width-mode': 'fixed',
        size: '2.5',
        gap: '0',
        'height-mode': 'fixed',
        'reference-height': height,
    };
    for (const [key, value] of Object.entries(preset)) $(key).value = value;
    document.querySelector('[name=scale][value=' + scale + ']').checked = true;
    savePreferences({ ...preset, scale });
    update(true);
}
$('weekly-preset').onclick = () =>
    applyPreset(
        'sqrt',
        {
            'period-type': 'week',
            alignment: 'Sunday',
            direction: 'back',
            values: 'daily',
        },
        '25',
    );
$('monthly-preset').onclick = () =>
    applyPreset(
        'raw',
        {
            'period-type': 'monthlyRows',
            'month-start': 'front',
            values: 'cumulative',
        },
        '1',
    );
$('sample').onclick = () => {
    data = sampleData();
    isSample = true;
    $('source').textContent = 'Exploring sample data';
    $('sample-badge').hidden = false;
    options();
};
$('download').onclick = () => {
    if (!stlBuffer) return;
    if (downloadURL) URL.revokeObjectURL(downloadURL);
    downloadURL = URL.createObjectURL(new Blob([stlBuffer], { type: 'model/stl' }));
    const a = document.createElement('a');
    a.href = downloadURL;
    const name =
        $('title')
            .value.toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'writing';
    a.download = `${name}-${summary.end}-${document.querySelector('[name=scale]:checked').value}.stl`;
    a.click();
};
options();
