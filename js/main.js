import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
    M_PER_UNIT, FLOOR_Y, waterColor, makeBackdrop, makeSurface, makeLightShafts,
    makeMarineSnow, makePlankton, makeBubbles, makeHeroText, makeSeaFloor,
} from './environment.js';
import { SPECIES, buildCreatures } from './creatures.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const IS_TOUCH = matchMedia('(pointer: coarse)').matches;
const isNarrow = () => innerWidth < 860;
const gsap = window.gsap;
const ScrollTrigger = window.ScrollTrigger;
if (gsap && ScrollTrigger) gsap.registerPlugin(ScrollTrigger);
const BOTTOM = 10935;

const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

/* =========================================================
   UI
   ========================================================= */
const sections = $$('.chapter');

// split headings into words for the reveal
$$('.split').forEach((el) => {
    const wrap = (node) => {
        [...node.childNodes].forEach((c) => {
            if (c.nodeType === 3) {
                const frag = document.createDocumentFragment();
                c.textContent.split(/(\s+)/).forEach((part) => {
                    if (!part) return;
                    if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
                    const w = document.createElement('span'); w.className = 'w';
                    const i = document.createElement('span'); i.textContent = part;
                    w.appendChild(i); frag.appendChild(w);
                });
                c.replaceWith(frag);
            } else if (c.nodeType === 1) wrap(c);
        });
    };
    wrap(el);
});

// smooth scrolling for nav links and the resurface button
let scrollTween = null;
function scrollToY(target, duration) {
    const start = window.scrollY;
    const dist = target - start;
    const dur = duration ?? clamp(Math.abs(dist) / 4, 900, 4200);
    const t0 = performance.now();
    cancelAnimationFrame(scrollTween);
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
        const p = Math.min(1, (now - t0) / dur);
        window.scrollTo(0, start + dist * ease(p));
        if (p < 1) scrollTween = requestAnimationFrame(step);
    };
    scrollTween = requestAnimationFrame(step);
}
['wheel', 'touchstart', 'keydown'].forEach((ev) => window.addEventListener(ev, () => cancelAnimationFrame(scrollTween), { passive: true }));
$$('a[href^="#"]').forEach((a) => a.addEventListener('click', (e) => {
    const t = $(a.getAttribute('href'));
    if (!t) return;
    e.preventDefault();
    const y = a.getAttribute('href') === '#top' ? 0 : t.offsetTop + t.offsetHeight / 2 - innerHeight / 2;
    scrollToY(y);
}));
$('#resurface').addEventListener('click', () => scrollToY(0, 5200));

// cursor
const cursor = $('.cursor');
const cDot = $('.cursor-dot');
const cRing = $('.cursor-ring');
const cLabel = $('.cursor-label');
const pointer = { x: innerWidth / 2, y: innerHeight / 2, rx: innerWidth / 2, ry: innerHeight / 2 };
window.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });
let domLabel = '';
let worldLabel = '';
function refreshLabel() {
    const label = domLabel || worldLabel;
    cLabel.textContent = label;
    cursor.classList.toggle('has-label', !!label);
}
$$('[data-cursor]').forEach((el) => {
    el.addEventListener('pointerenter', () => { cursor.classList.add('hover'); domLabel = el.dataset.cursor || ''; refreshLabel(); });
    el.addEventListener('pointerleave', () => { cursor.classList.remove('hover'); domLabel = ''; refreshLabel(); });
});
function updateCursor() {
    pointer.rx += (pointer.x - pointer.rx) * 0.18;
    pointer.ry += (pointer.y - pointer.ry) * 0.18;
    cDot.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0)`;
    cRing.style.transform = `translate3d(${pointer.rx}px, ${pointer.ry}px, 0)`;
}

// magnetic buttons
if (!IS_TOUCH && gsap) {
    $$('.magnetic').forEach((el) => {
        el.addEventListener('pointermove', (e) => {
            const r = el.getBoundingClientRect();
            gsap.to(el, { x: (e.clientX - (r.left + r.width / 2)) * 0.3, y: (e.clientY - (r.top + r.height / 2)) * 0.4, duration: 0.6, ease: 'power3.out' });
        });
        el.addEventListener('pointerleave', () => gsap.to(el, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)' }));
    });
}

// lightbox
const lightbox = $('#lightbox');
$$('.cat').forEach((c) => c.addEventListener('click', () => {
    $('img', lightbox).src = c.dataset.src;
    lightbox.classList.add('open');
    lightbox.setAttribute('aria-hidden', 'false');
}));
const closeLb = () => { lightbox.classList.remove('open'); lightbox.setAttribute('aria-hidden', 'true'); };
lightbox.addEventListener('click', closeLb);

// field log
const logbook = $('#logbook');
const logBtn = $('#logbook-btn');
// ?all: show-everything mode, with a fresh field log that isn't saved
const SHOW_ALL = new URLSearchParams(location.search).has('all');
const discovered = SHOW_ALL ? {} : store.get('descent.discovered', {});
function renderLog() {
    $('#logbook-list').innerHTML = SPECIES.map((s) => {
        const seen = s.id in discovered;
        const d = discovered[s.id];
        return `<li class="${seen ? '' : 'locked'}">
            <span class="sp-name">${seen ? s.name : '? ? ?'}</span>
            <span class="sp-depth">${seen ? `Sighted at ${d.toLocaleString()} m` : s.range}</span>
            <span class="sp-rarity r-${s.rarity}">${s.rarity}</span>
        </li>`;
    }).join('');
    $('#logbook-count').textContent = `${Object.keys(discovered).length}/${SPECIES.length}`;
}
renderLog();
const toggleLog = (open) => { logbook.classList.toggle('open', open); logbook.setAttribute('aria-hidden', String(!open)); };
logBtn.addEventListener('click', () => toggleLog(!logbook.classList.contains('open')));
$('#logbook-close').addEventListener('click', () => toggleLog(false));
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeLb(); toggleLog(false); } });

function toast(species, depth) {
    const el = document.createElement('div');
    el.className = species.rarity === 'legendary' ? 'toast legendary' : 'toast';
    el.innerHTML = `<span class="toast-gem r-${species.rarity}">◆</span>
        <span class="toast-text"><small class="r-${species.rarity}">New sighting · ${species.rarity}</small><strong>${species.name}</strong></span>
        <span class="toast-depth">${depth.toLocaleString()} m</span>`;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 700); }, species.rarity === 'legendary' ? 4300 : 4200);
}
function discover(id, depth) {
    if (id in discovered) return;
    const sp = SPECIES.find((s) => s.id === id);
    discovered[id] = Math.round(depth);
    if (!SHOW_ALL) store.set('descent.discovered', discovered);
    renderLog();
    toast(sp, Math.round(depth));
    logBtn.classList.remove('bump'); void logBtn.offsetWidth; logBtn.classList.add('bump');
    sound.chime(sp.rarity);
}

// depth gauge
const ZONES = [['Sunlight', 0], ['Twilight', 200], ['Midnight', 1000], ['Abyssal', 4000], ['Hadal', 6000]];
const gaugeFrac = (d) => Math.sqrt(clamp(d / BOTTOM, 0, 1));
$('#gauge-zones').innerHTML = ZONES.map(([n, d]) => `<li style="top:${gaugeFrac(d) * 100}%">${n}</li>`).join('')
    + `<li style="top:100%">Challenger Deep</li>`;
const zoneEls = $$('#gauge-zones li');
const depthNum = $('#depth-num');
const zoneName = $('#zone-name');
const gaugeFill = $('#gauge-fill');
const gaugeMarker = $('#gauge-marker');
const statP = $('#stat-pressure');
const statT = $('#stat-temp');
const statL = $('#stat-light');
let lastHud = '';
function updateHud(d) {
    const key = Math.round(d);
    if (String(key) === lastHud) return;
    lastHud = String(key);
    depthNum.textContent = key.toLocaleString();
    const f = gaugeFrac(d);
    gaugeFill.style.transform = `scaleY(${f})`;
    gaugeMarker.style.transform = `translateY(${f * gaugeFill.parentElement.offsetHeight}px)`;
    let zi = 0;
    ZONES.forEach(([, zd], i) => { if (d >= zd) zi = i; });
    if (d >= BOTTOM - 40) zi = ZONES.length;
    zoneEls.forEach((el, i) => el.classList.toggle('active', i === zi));
    zoneName.textContent = zi === ZONES.length ? 'The bottom' : `${ZONES[zi][0]} zone`;
    statP.textContent = `${Math.round(1 + d / 10.06).toLocaleString()} atm`;
    const temp = d < 200 ? 22 - d * 0.05 : d < 1000 ? 12 - (d - 200) * 0.01 : d < 4000 ? 4 - (d - 1000) * 0.00083 : 1.5 + (d - 4000) * 0.00012;
    statT.textContent = `${temp.toFixed(1)}°C`;
    const light = 100 * Math.exp(-d / 42);
    statL.textContent = d > 950 ? 'Floodlights' : light >= 1 ? `${Math.round(light)}%` : `${light.toFixed(2)}%`;
}

// active nav
let activeIndex = -1;
const navMap = { About: '#about', Education: '#about', Work: '#work', Projects: '#projects', Cats: '#projects', Contact: '#contact' };
function updateActiveSection() {
    const mid = innerHeight / 2;
    let idx = 0;
    for (let i = 0; i < sections.length; i++) if (sections[i].getBoundingClientRect().top <= mid) idx = i;
    if (idx === activeIndex) return;
    activeIndex = idx;
    const ch = sections[idx].dataset.chapter;
    $$('.topnav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === navMap[ch]));
}

// scroll reveals (no animated CSS blur: it re-rasterises the glass every frame)
function setupReveals() {
    if (!gsap || !ScrollTrigger) return;
    $$('.chapter:not(.hero)').forEach((sec) => {
        const panel = $('.panel, .intro-block, .contact-inner', sec);
        if (!panel) return;
        const words = $$('.split .w > span', panel);
        const rest = [...panel.children].filter((c) => !c.classList.contains('split') && !c.querySelector('.split'));
        const tl = gsap.timeline({
            scrollTrigger: { trigger: sec, start: 'top 72%', end: 'bottom 20%', toggleActions: 'play reverse play reverse' },
            defaults: { ease: 'expo.out' },
        });
        if (panel.classList.contains('panel')) tl.fromTo(panel, { opacity: 0, y: 110, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 1.5 }, 0);
        if (words.length) tl.fromTo(words, { yPercent: 115, rotate: 4 }, { yPercent: 0, rotate: 0, duration: 1.3, stagger: 0.06 }, 0.1);
        if (rest.length) tl.fromTo(rest, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 1.1, stagger: 0.05 }, 0.25);
    });
}

/* =========================================================
   Sound (synthesised, off by default)
   ========================================================= */
const sound = (() => {
    let ctx = null, master, rumbleLP, hiss, hissGain, delay, on = false, lastPing = 0, lastWhale = -30;
    function noiseBuffer(brown) {
        const b = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
        const d = b.getChannelData(0);
        let last = 0;
        for (let i = 0; i < d.length; i++) {
            const w = Math.random() * 2 - 1;
            if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
        }
        return b;
    }
    function init() {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
        const rumble = ctx.createBufferSource(); rumble.buffer = noiseBuffer(true); rumble.loop = true;
        rumbleLP = ctx.createBiquadFilter(); rumbleLP.type = 'lowpass'; rumbleLP.frequency.value = 600;
        const rg = ctx.createGain(); rg.gain.value = 0.55;
        rumble.connect(rumbleLP).connect(rg).connect(master); rumble.start();
        hiss = ctx.createBufferSource(); hiss.buffer = noiseBuffer(false); hiss.loop = true;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.6;
        hissGain = ctx.createGain(); hissGain.gain.value = 0.02;
        hiss.connect(bp).connect(hissGain).connect(master); hiss.start();
        delay = ctx.createDelay(1.5); delay.delayTime.value = 0.42;
        const fb = ctx.createGain(); fb.gain.value = 0.38;
        delay.connect(fb).connect(delay); delay.connect(master);
    }
    function blip(freq, dur, gain, type = 'sine', toDelay = false, sweepTo) {
        if (!on) return;
        const o = ctx.createOscillator(); o.type = type;
        const g = ctx.createGain();
        const t = ctx.currentTime;
        o.frequency.setValueAtTime(freq, t);
        if (sweepTo) o.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(gain, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(master);
        if (toDelay) g.connect(delay);
        o.start(t); o.stop(t + dur + 0.05);
    }
    return {
        toggle() {
            if (!ctx) init();
            on = !on;
            if (ctx.state === 'suspended') ctx.resume();
            master.gain.cancelScheduledValues(ctx.currentTime);
            master.gain.linearRampToValueAtTime(on ? 0.6 : 0, ctx.currentTime + 0.8);
            return on;
        },
        update(depth, t, whaleNear) {
            if (!on) return;
            rumbleLP.frequency.setTargetAtTime(lerp(900, 110, smooth(0, 4000, depth)), ctx.currentTime, 0.4);
            hissGain.gain.setTargetAtTime(0.03 * (1 - smooth(0, 250, depth)), ctx.currentTime, 0.4);
            if (depth > 900 && t - lastPing > 6.5) { lastPing = t; blip(1320, 1.1, 0.08, 'sine', true); }
            if (whaleNear && t - lastWhale > 22) {
                lastWhale = t;
                const o = ctx.createOscillator(); o.type = 'sawtooth';
                const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
                const g = ctx.createGain(); const now = ctx.currentTime;
                const vib = ctx.createOscillator(); vib.frequency.value = 5; const vg = ctx.createGain(); vg.gain.value = 6;
                vib.connect(vg).connect(o.frequency);
                o.frequency.setValueAtTime(150, now);
                o.frequency.linearRampToValueAtTime(290, now + 1.4);
                o.frequency.linearRampToValueAtTime(120, now + 3.4);
                g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(0.07, now + 0.6); g.gain.linearRampToValueAtTime(0, now + 3.6);
                o.connect(lp).connect(g).connect(master); g.connect(delay);
                o.start(now); vib.start(now); o.stop(now + 3.8); vib.stop(now + 3.8);
            }
        },
        bubble() { blip(500 + Math.random() * 300, 0.12, 0.06, 'sine', false, 1500 + Math.random() * 600); },
        roar() {
            if (!on) return;
            const now = ctx.currentTime;
            const out = ctx.createGain();
            out.gain.setValueAtTime(0, now);
            out.gain.linearRampToValueAtTime(0.5, now + 0.35);
            out.gain.linearRampToValueAtTime(0.35, now + 1.6);
            out.gain.linearRampToValueAtTime(0, now + 3.2);
            const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
            lp.frequency.setValueAtTime(140, now); lp.frequency.linearRampToValueAtTime(420, now + 0.4); lp.frequency.linearRampToValueAtTime(110, now + 3.0);
            lp.connect(out).connect(master); out.connect(delay);
            [46, 61, 92].forEach((f, i) => {
                const o = ctx.createOscillator(); o.type = 'sawtooth';
                o.frequency.setValueAtTime(f, now); o.frequency.linearRampToValueAtTime(f * 0.78, now + 3.0);
                const g = ctx.createGain(); g.gain.value = [0.5, 0.35, 0.18][i];
                o.connect(g).connect(lp); o.start(now); o.stop(now + 3.3);
            });
            const n = ctx.createBufferSource(); n.buffer = noiseBuffer(true);
            const ng = ctx.createGain(); ng.gain.value = 1.4;
            n.connect(ng).connect(lp); n.start(now); n.stop(now + 3.3);
        },
        chime(rarity) {
            const base = { common: 660, uncommon: 740, rare: 880, epic: 990, legendary: 1175 }[rarity] || 660;
            blip(base, 0.9, 0.06, 'sine', true);
            setTimeout(() => blip(base * 1.5, 1.1, 0.05, 'sine', true), 120);
        },
    };
})();
$('#sound').addEventListener('click', (e) => {
    const on = sound.toggle();
    e.currentTarget.setAttribute('aria-pressed', String(on));
    $('.sound-text', e.currentTarget).textContent = on ? 'Sound on' : 'Sound off';
});

/* =========================================================
   WebGL world
   ========================================================= */
let renderer;
try {
    renderer = new THREE.WebGLRenderer({ canvas: $('#webgl'), antialias: false, powerPreference: 'high-performance' });
    if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 unavailable');
} catch (err) {
    console.warn('WebGL unavailable, falling back to 2D.', err);
    renderer = null;
}

function finishLoading(withWorld, onReveal) {
    window.__worldReady = true;
    const loader = $('#loader');
    const done = () => {
        document.body.classList.remove('loading');
        loader && loader.remove();
        setupReveals();
        updateActiveSection();
        onReveal && onReveal();
        if (gsap) {
            gsap.fromTo('.hero-reveal', { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 1.6, stagger: 0.12, ease: 'expo.out', delay: withWorld ? 1.2 : 0.1 });
            gsap.fromTo('.topbar, .gauge, .gauge-hud, .logbook-btn', { opacity: 0 }, { opacity: 1, duration: 1.4, delay: withWorld ? 1.5 : 0.2 });
        }
    };
    if (!loader || !gsap) { done(); return; }
    gsap.to(loader, { opacity: 0, duration: 1.0, delay: 0.3, ease: 'power2.inOut', onComplete: done });
}

// scroll anchors: the depth reached at each section's centre
let anchors = [];
function measureAnchors() {
    const max = document.documentElement.scrollHeight - innerHeight;
    anchors = sections.map((s, i) => ({
        y: i === 0 ? 0 : clamp(s.offsetTop + s.offsetHeight / 2 - innerHeight / 2, 0, max),
        d: +s.dataset.depth,
    }));
}
measureAnchors();
window.addEventListener('load', measureAnchors);
function depthFromScroll(sy) {
    let i = 0;
    while (i < anchors.length - 1 && sy >= anchors[i + 1].y) i++;
    const a = anchors[i];
    const b = anchors[Math.min(i + 1, anchors.length - 1)];
    const t = smooth(0.1, 0.9, (sy - a.y) / Math.max(1, b.y - a.y));
    return lerp(a.d, b.d, t);
}

if (!renderer) {
    document.body.classList.add('no-webgl');
    finishLoading(false);
    (function loop() {
        updateCursor(); updateActiveSection();
        updateHud(depthFromScroll(window.scrollY));
        requestAnimationFrame(loop);
    })();
} else {
    initWorld();
}

function initWorld() {
    window.__worldStarted = true; // tells the safety net the engine is booting
    const narrow = isNarrow();
    const PR = Math.min(window.devicePixelRatio, narrow ? 1.5 : 2);
    renderer.setPixelRatio(PR);
    renderer.setSize(innerWidth, innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 1200);
    camera.position.set(0, -1, 14);

    const U = {
        uTime: { value: 0 },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0.025 },
        uLampDir: { value: new THREE.Vector3(0, 0, -1) },
        uLamp: { value: 0 },
        uBeast: { value: new THREE.Vector4(0, 0, 0, 0) },
    };

    const backdrop = makeBackdrop(U);
    const surface = makeSurface(U);
    const shafts = makeLightShafts(U, narrow ? 8 : 14);
    const snow = makeMarineSnow(U, narrow ? 1800 : 3600);
    const plankton = makePlankton(U, narrow ? 2600 : 5200);
    const bubbles = makeBubbles(U, narrow ? 140 : 260);
    const floor = makeSeaFloor(U, narrow);
    scene.add(backdrop, surface, shafts, snow, plankton, bubbles, floor);
    const creatures = buildCreatures(U, { narrow, vents: floor.userData.vents });
    creatures.forEach((c) => scene.add(c.object));
    const whale = creatures.find((c) => c.species === 'whale');

    let heroText = null;
    const heroTextReady = makeHeroText(U).then((m) => { heroText = m; scene.add(m); fitHero(); });
    const HERO_CAM = new THREE.Vector3(0, -1.2, 14);
    const HERO_LOOK = new THREE.Vector3(0, 1.4, 0);
    function fitHero() {
        if (!heroText) return;
        const dist = HERO_CAM.distanceTo(new THREE.Vector3(0, 0.9, 0));
        const visH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * dist;
        const visW = visH * camera.aspect;
        const w = Math.min(visW * (isNarrow() ? 0.92 : 0.74), visH * 0.36 * heroText.userData.aspect);
        heroText.scale.setScalar(w / heroText.userData.aspect);
        heroText.position.set(0, isNarrow() ? 1.6 : 1.1, 0);
        heroText.lookAt(HERO_CAM);
    }

    /* ---------- Post ---------- */
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(PR);
    composer.setSize(innerWidth, innerHeight);
    composer.addPass(new RenderPass(scene, camera));
    // soft-cap extreme highlights before bloom: very bright pinpoints otherwise bloom into a square
    composer.addPass(new ShaderPass({
        uniforms: { tDiffuse: { value: null } },
        vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`uniform sampler2D tDiffuse; varying vec2 vUv;
            void main(){ vec4 c = texture2D(tDiffuse, vUv); float m = max(max(c.r, c.g), c.b); float k = m > 1.0 ? (1.0 + log(m)) / m : 1.0; gl_FragColor = vec4(c.rgb * min(k, 1.0), c.a); }`,
    }));
    const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.6, 0.32, 0.7);
    // the two widest blur levels work at 1/16 and 1/32 resolution and turn tiny bright dots into soft squares
    bloom.compositeMaterial.uniforms.bloomFactors.value = [1.0, 0.85, 0.55, 0.16, 0.04];
    composer.addPass(bloom);
    const finalPass = new ShaderPass({
        uniforms: {
            tDiffuse: { value: null }, uTime: { value: 0 }, uSpeed: { value: 0 }, uDepth: { value: 0 },
            uTint: { value: new THREE.Color() }, uAspect: { value: innerWidth / innerHeight },
        },
        vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
            uniform sampler2D tDiffuse; uniform float uTime, uSpeed, uDepth, uAspect; uniform vec3 uTint;
            varying vec2 vUv;
            float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
            void main(){
              vec2 uv = vUv;
              // the whole view wobbles gently, like looking through water
              float wob = 0.0011 + uSpeed * 0.004;
              uv += vec2(sin(uv.y * 22.0 + uTime * 1.7), cos(uv.x * 17.0 + uTime * 1.3)) * wob;
              vec2 c = uv - 0.5;
              float d = length(c * vec2(uAspect, 1.0)) / uAspect * 1.4;
              // descending fast: vertical streaks
              vec3 col = vec3(0.0);
              float taps = 7.0;
              for (float i = 0.0; i < 7.0; i++){
                vec2 o = vec2(0.0, (i / (taps - 1.0) - 0.5) * uSpeed * 0.05);
                vec2 ab = c * (0.0015 + uSpeed * 0.01);
                col.r += texture2D(tDiffuse, uv + o + ab).r;
                col.g += texture2D(tDiffuse, uv + o).g;
                col.b += texture2D(tDiffuse, uv + o - ab).b;
              }
              col /= taps;
              col *= 1.0 - smoothstep(0.35, 1.05, d) * mix(0.45, 0.85, uDepth);
              col += (hash(vUv * 1000.0 + fract(uTime * 7.0) * 100.0) - 0.5) * 0.012;
              gl_FragColor = vec4(max(col, 0.0), 1.0);
            }`,
    });
    composer.addPass(finalPass);
    composer.addPass(new OutputPass());

    /* ---------- Interaction ---------- */
    const mouseNDC = new THREE.Vector2(0, 0);
    const mouseSmooth = new THREE.Vector2(0, 0);
    const mouseWorld = new THREE.Vector3(0, 9999, 0);
    const raycaster = new THREE.Raycaster();
    let pointerInside = false;
    let lastStir = 0;
    let lastRipple = 0;
    let lastPx = 0, lastPy = 0;
    window.addEventListener('pointermove', (e) => {
        mouseNDC.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
        pointerInside = true;
        const now = U.uTime.value;
        const speed = Math.hypot(e.clientX - lastPx, e.clientY - lastPy);
        lastPx = e.clientX; lastPy = e.clientY;
        raycaster.setFromCamera(mouseNDC, camera);
        mouseWorld.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, 11);
        if (now - lastStir > 0.035) { lastStir = now; plankton.userData.stir(mouseWorld, now); }
        if (heroText && heroText.visible && now - lastRipple > 0.07 && speed > 2) {
            const hit = raycaster.intersectObject(heroText, false)[0];
            if (hit && hit.uv) { lastRipple = now; heroText.userData.ripple(hit.uv.x, hit.uv.y, now, clamp(speed / 30, 0.35, 1.2)); }
        }
    }, { passive: true });
    document.addEventListener('pointerleave', () => { pointerInside = false; mouseWorld.set(0, 9999, 0); });
    window.addEventListener('click', (e) => {
        if (e.target.closest('a, button, .panel, .topbar, .logbook, .lightbox')) return;
        raycaster.setFromCamera(mouseNDC, camera);
        const p = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, 9);
        bubbles.userData.burst(p, U.uTime.value, 22);
        plankton.userData.stir(p, U.uTime.value);
        sound.bubble();
        if (heroText && heroText.visible) {
            const hit = raycaster.intersectObject(heroText, false)[0];
            if (hit && hit.uv) heroText.userData.ripple(hit.uv.x, hit.uv.y, U.uTime.value, 1.6);
        }
    });

    /* ---------- Resize ---------- */
    function onResize() {
        camera.aspect = innerWidth / innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(innerWidth, innerHeight);
        composer.setSize(innerWidth, innerHeight);
        finalPass.uniforms.uAspect.value = innerWidth / innerHeight;
        measureAnchors();
        fitHero();
        ScrollTrigger && ScrollTrigger.refresh();
    }
    let resizeT;
    window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(onResize, 120); });

    /* ---------- Camera from depth ---------- */
    const camPos = new THREE.Vector3().copy(HERO_CAM);
    const camLook = new THREE.Vector3().copy(HERO_LOOK);
    const goalPos = new THREE.Vector3();
    const goalLook = new THREE.Vector3();
    function cameraGoal(depth) {
        const cy = -depth / M_PER_UNIT;
        const surfaceT = smooth(0, 70, depth);
        const bottomT = smooth(9300, BOTTOM, depth);
        goalPos.set(0, lerp(HERO_CAM.y, cy, surfaceT) + bottomT * 4.2, lerp(HERO_CAM.z, 14, surfaceT));
        const pitch = lerp(HERO_LOOK.y - HERO_CAM.y, -0.9, surfaceT) - bottomT * 4.5;
        goalLook.set(0, goalPos.y + pitch, lerp(0, 0, surfaceT) - bottomT * 6);
    }

    /* ---------- Loading + GPU warm-up ---------- */
    const loaderNum = $('#loader-num');
    const loaderWater = $('#loader-water');
    let shown = 0;
    let progress = 0.1;
    const counter = setInterval(() => {
        shown += (progress * 100 - shown) * 0.12;
        loaderNum.textContent = Math.round(shown);
        loaderWater.style.transform = `translateY(${100 - shown}%)`;
    }, 30);
    const minTime = new Promise((r) => setTimeout(r, 1300));
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    // Compile every shader and draw each depth once behind the loader, so nothing compiles mid-dive.
    // The leviathan's raymarched head is expensive to compile and only appears at the very bottom,
    // so it is compiled in the background after the page opens instead of holding up the loader.
    const lateCreature = creatures.find((c) => c.species === 'leviathan');
    function insideLate(o) { for (let x = o; x; x = x.parent) if (lateCreature && x === lateCreature.object) return true; return false; }
    function compileLate() {
        if (!lateCreature) return;
        const o = lateCreature.object;
        const was = o.visible;
        o.visible = true;
        renderer.setRenderTarget(composer.readBuffer);
        try { (renderer.compileAsync ? renderer.compileAsync(o, camera, scene) : Promise.resolve(renderer.compile(o, camera, scene))).catch(() => {}); } catch { /* compiles on first use instead */ }
        renderer.setRenderTarget(null);
        o.visible = was;
    }
    async function warmUp() {
        const hidden = [];
        scene.traverse((o) => { if (!o.visible && !insideLate(o)) { hidden.push(o); o.visible = true; } });
        if (lateCreature) lateCreature.object.visible = false;
        // compile against the composer's offscreen target: that's the shader variant actually used
        // (compiling for the canvas produces a different variant, which then compiles again mid-dive)
        renderer.setRenderTarget(composer.readBuffer);
        try {
            if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
            else renderer.compile(scene, camera);
        } catch { renderer.compile(scene, camera); }
        renderer.setRenderTarget(null);
        progress = 0.7;
        const t0 = performance.now();
        // heaviest scenes first, in case the time budget runs out on a slow GPU
        const stops = [BOTTOM, 130, 5700, 3175, 7600, 650, 1500, 2600, 4600, 0];
        for (const d of stops) {
            if (performance.now() - t0 > 2000) break; // slow GPU: don't hold the loader hostage
            setDepthUniforms(d);
            cameraGoal(d);
            camera.position.copy(goalPos);
            camera.lookAt(goalLook);
            camera.updateMatrixWorld();
            creatures.forEach((c) => { if (c === lateCreature) return; c.update(0, 0.016, { camY: camera.position.y, mouse: mouseWorld, camera }); c.object.visible = true; });
            composer.render();
        }
        hidden.forEach((o) => { o.visible = false; });
        progress = 0.85;
    }
    // Let the browser paint every section once while the loader still covers the page.
    async function primeDom() {
        const y0 = window.scrollY;
        const max = document.documentElement.scrollHeight - innerHeight;
        const step = innerHeight * 0.9;
        const t0 = performance.now();
        for (let yy = step; yy < max + step; yy += step) {
            if (performance.now() - t0 > 1800) break;
            window.scrollTo(0, Math.min(yy, max));
            progress = 0.85 + 0.15 * Math.min(1, yy / Math.max(1, max));
            await nextFrame();
        }
        window.scrollTo(0, y0);
        await nextFrame();
        snapCamera = true;
        lastScroll = window.scrollY;
        velocity = 0;
    }

    Promise.all([heroTextReady, minTime]).then(async () => {
        progress = 0.5;
        try { await warmUp(); } catch (err) { console.warn('warm-up skipped', err); }
        try { await primeDom(); } catch (err) { console.warn('dom prime skipped', err); }
        progress = 1;
        setTimeout(() => {
            clearInterval(counter);
            finishLoading(true, () => {
                setTimeout(compileLate, 1200);
                if (!heroText) return;
                if (REDUCED) { heroText.userData.mat.uniforms.uReveal.value = 1; return; }
                gsap.to(heroText.userData.mat.uniforms.uReveal, { value: 1, duration: 3.2, ease: 'power2.out', delay: 0.2 });
                // a few ripples as the name surfaces
                [0.25, 0.5, 0.75].forEach((u, i) => setTimeout(() => heroText.userData.ripple(u, 0.5, U.uTime.value, 0.9), 500 + i * 380));
            });
        }, 250);
    });

    /* ---------- Depth-driven look ---------- */
    const fogC = new THREE.Color();
    let lastLabelCheck = 0;
    function setDepthUniforms(depth) {
        waterColor(depth, fogC);
        U.uFogColor.value.copy(fogC);
        U.uFogDensity.value = lerp(0.022, 0.034, smooth(0, 1500, depth));
        U.uLamp.value = smooth(750, 1350, depth);
        backdrop.material.uniforms.uSun.value = Math.exp(-depth / 130);
        renderer.setClearColor(fogC);
        bloom.strength = lerp(0.35, 1.0, smooth(150, 1400, depth));
        bloom.threshold = lerp(0.85, 0.6, smooth(150, 1400, depth));
        plankton.material.uniforms.uVis.value = smooth(450, 1100, depth);
        finalPass.uniforms.uDepth.value = smooth(0, 3000, depth);
    }

    /* ---------- Discovery ---------- */
    const seenTime = new Map();
    const tmpV = new THREE.Vector3();
    const frustum = new THREE.Frustum();
    const projM = new THREE.Matrix4();
    function checkSightings(dt, depth) {
        projM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projM);
        creatures.forEach((c) => {
            if (!c.object.visible || c.species in discovered) return;
            const dist = c.focus.distanceTo(camera.position);
            tmpV.copy(c.focus).project(camera);
            const onScreen = frustum.containsPoint(c.focus) && Math.abs(tmpV.x) < 0.92 && Math.abs(tmpV.y) < 0.92;
            const range = depth > 900 ? 30 : 42;
            if (onScreen && dist < range + c.radius) {
                const s = (seenTime.get(c.species) || 0) + dt;
                seenTime.set(c.species, s);
                if (s > 0.7) discover(c.species, depth);
            } else seenTime.set(c.species, 0);
        });
    }
    function hoverCreature() {
        if (IS_TOUCH || !pointerInside) return '';
        raycaster.setFromCamera(mouseNDC, camera);
        let best = null, bestD = Infinity;
        creatures.forEach((c) => {
            if (!c.object.visible) return;
            const d = raycaster.ray.distanceSqToPoint(c.focus);
            const along = tmpV.copy(c.focus).sub(raycaster.ray.origin).dot(raycaster.ray.direction);
            if (along > 0 && along < 45 && d < c.radius * c.radius && along < bestD) { bestD = along; best = c; }
        });
        if (!best) return '';
        const sp = SPECIES.find((s) => s.id === best.species);
        return best.species in discovered ? sp.name : '???';
    }

    /* ---------- Adaptive quality (median frame time, only steps down) ---------- */
    let prCurrent = PR, perfAcc = 0, perfSamples = [];
    function adaptQuality(raw) {
        if (!window.__worldReady || document.hidden || raw > 1 || prCurrent <= 1) return;
        perfAcc += raw; perfSamples.push(raw);
        if (perfAcc < 2) return;
        perfSamples.sort((a, b) => a - b);
        const median = perfSamples[perfSamples.length >> 1];
        perfAcc = 0; perfSamples = [];
        if (median > 1 / 28) {
            prCurrent = Math.max(1, prCurrent - 0.25);
            renderer.setPixelRatio(prCurrent); composer.setPixelRatio(prCurrent);
            renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
        }
    }

    /* ---------- Debug: ?pin=<species> parks a creature in front of the camera on a turntable ---------- */
    const PIN = new URLSearchParams(location.search).get('pin');
    if (PIN) window.__dbg = { scene, bloom, composer, finalPass, creatures };
    function pinCreature(t) {
        const c = creatures.find((x) => x.species === PIN);
        if (!c) return;
        const target = c.items ? c.items[0] : c.object;
        c.object.visible = true;
        c.items && c.items.forEach((m, i) => { m.visible = i === 0; });
        const fwdV = new THREE.Vector3();
        camera.getWorldDirection(fwdV);
        target.position.copy(camera.position).addScaledVector(fwdV, 13);
        target.rotation.set(0.12, Math.PI / 2 + Math.sin(t * 0.5) * 0.7, 0);
    }

    /* ---------- Loop ---------- */
    const clock = new THREE.Clock();
    let lastScroll = window.scrollY;
    let velocity = 0;
    let snapCamera = true;
    let depthSmooth = 0;
    let openSide = 1;
    const fwd = new THREE.Vector3();
    const FAR_AWAY = new THREE.Vector3(0, 9999, 0);
    const fx = { shake: 0, roar: false };

    function tick() {
        const raw = clock.getDelta();
        const dt = Math.min(raw, 0.05);
        adaptQuality(raw);
        const t = clock.elapsedTime;
        U.uTime.value = t;
        finalPass.uniforms.uTime.value = t;
        updateCursor();
        updateActiveSection();

        const sy = window.scrollY;
        velocity += ((sy - lastScroll) / Math.max(dt, 0.001) - velocity) * 0.08;
        lastScroll = sy;
        const vn = REDUCED ? 0 : clamp(Math.abs(velocity) / 4000, 0, 1);

        const depthGoal = depthFromScroll(sy);
        depthSmooth = snapCamera ? depthGoal : lerp(depthSmooth, depthGoal, 1 - Math.exp(-dt * (REDUCED ? 14 : 3.2)));
        const depth = Math.max(0, depthSmooth);
        cameraGoal(depth);
        if (snapCamera) { camPos.copy(goalPos); camLook.copy(goalLook); snapCamera = false; }
        const k = 1 - Math.exp(-dt * (REDUCED ? 14 : 4));
        camPos.lerp(goalPos, k);
        camLook.lerp(goalLook, k);
        mouseSmooth.lerp(mouseNDC, 1 - Math.exp(-dt * 2.5));
        camera.position.copy(camPos);
        camera.position.x += mouseSmooth.x * 0.6 + Math.sin(t * 0.21) * 0.25;
        camera.position.y += mouseSmooth.y * 0.35 + Math.sin(t * 0.33) * 0.12;
        camera.lookAt(camLook.x + mouseSmooth.x * 0.3, camLook.y, camLook.z);
        camera.rotateZ(Math.sin(t * 0.25) * 0.012);
        camera.fov = 50 + vn * 10;
        camera.updateProjectionMatrix();
        backdrop.position.copy(camera.position);
        camera.getWorldDirection(fwd);
        U.uLampDir.value.copy(fwd);

        setDepthUniforms(depth);
        finalPass.uniforms.uSpeed.value = vn;
        shafts.userData.update(camera, Math.exp(-depth / 90));
        surface.visible = depth < 400;
        bubbles.visible = depth < 450;
        floor.visible = depth > 9000;
        if (heroText) {
            const scatter = smooth(0, 70, depth);
            heroText.userData.mat.uniforms.uScatter.value = scatter;
            heroText.visible = scatter < 0.999;
        }
        updateHud(depth);

        const sec = sections[Math.max(0, activeIndex)];
        const sideGoal = sec && sec.classList.contains('right') ? -1 : 1;
        openSide += (sideGoal - openSide) * (1 - Math.exp(-dt * 1.2));
        fx.shake = 0; fx.roar = false;
        const ctx = { camY: camera.position.y, mouse: pointerInside ? mouseWorld : FAR_AWAY, camera, t, side: openSide, fx, U };
        creatures.forEach((c) => c.update(t, dt, ctx));
        if (fx.roar) sound.roar();
        if (fx.shake > 0 && !REDUCED) {
            camera.position.x += (Math.random() - 0.5) * fx.shake;
            camera.position.y += (Math.random() - 0.5) * fx.shake;
            camera.rotateZ((Math.random() - 0.5) * fx.shake * 0.02);
        }
        if (PIN) pinCreature(t);
        if (window.__worldReady) {
            checkSightings(dt, depth);
            if (t - lastLabelCheck > 0.1) {
                lastLabelCheck = t;
                const label = hoverCreature();
                if (label !== worldLabel) { worldLabel = label; refreshLabel(); }
            }
        }
        sound.update(depth, t, whale && whale.object.visible && whale.focus.distanceTo(camera.position) < 70);

        composer.render();
        requestAnimationFrame(tick);
    }
    tick();
}
