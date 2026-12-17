import { readFinish } from './viewer.js';

const get = (id) => document.getElementById(id);

export function setupFullscreen() {
    const view = get('viewport');
    const toggle = get('fullscreen');
    toggle.hidden = false;
    const backgrounds = [];
    function expand(active) {
        view.classList.toggle('expanded', active);
        document.documentElement.classList.toggle('preview-open', active);
        toggle.textContent = active ? 'Exit fullscreen' : 'Fullscreen';
        if (active) {
            for (let child = view; child !== document.body; child = child.parentElement) {
                for (const sibling of child.parentElement.children) {
                    if (sibling !== child && !sibling.inert) {
                        backgrounds.push(sibling);
                        sibling.inert = true;
                    }
                }
            }
        } else {
            for (const sibling of backgrounds.splice(0)) sibling.inert = false;
        }
        toggle.focus({ preventScroll: true });
    }
    toggle.onclick = async () => {
        if (document.fullscreenElement === view) {
            await document.exitFullscreen();
        } else if (view.classList.contains('expanded')) {
            expand(false);
        } else {
            expand(true);
            if (document.fullscreenEnabled) {
                try {
                    await view.requestFullscreen();
                } catch {
                    /* Stay in the window-filling view if native fullscreen is unavailable. */
                }
            }
        }
    };
    document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement && view.classList.contains('expanded')) expand(false);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !document.fullscreenElement && view.classList.contains('expanded'))
            expand(false);
    });
}

export function setupAR(current) {
    const prepare = get('prepare-ar');
    const link = get('quick-look');
    const status = get('ar-status');
    if (!link.relList.supports?.('ar')) return () => {};
    let generation = 0;
    let url;
    function invalidate() {
        generation++;
        if (url) URL.revokeObjectURL(url);
        url = null;
        link.removeAttribute('href');
        link.hidden = true;
        status.textContent = '';
        prepare.hidden = false;
        prepare.disabled = get('download').disabled;
        prepare.textContent = 'Prepare AR';
    }
    invalidate();
    prepare.onclick = async () => {
        const version = ++generation;
        const { buffer, model } = current();
        prepare.disabled = true;
        prepare.textContent = 'Preparing AR…';
        status.textContent = '';
        try {
            const { makeUSDZ } = await import('./ar.js');
            if (version !== generation) return;
            const blob = await makeUSDZ(buffer, model, readFinish());
            if (version !== generation) return;
            url = URL.createObjectURL(blob);
            link.href = url + '#allowsContentScaling=0';
            prepare.hidden = true;
            link.hidden = false;
            link.focus({ preventScroll: true });
        } catch {
            if (version !== generation) return;
            invalidate();
            status.textContent = 'Couldn’t prepare AR. Try again or use a smaller model.';
        }
    };
    return invalidate;
}
