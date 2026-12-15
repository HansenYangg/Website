/* =========================================================
   Hansen Yang — a flight through space
   Three.js world + scroll-driven camera + GSAP UI
   ========================================================= */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const gsap = window.gsap;
const ScrollTrigger = window.ScrollTrigger;
if (gsap && ScrollTrigger) gsap.registerPlugin(ScrollTrigger);

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const IS_TOUCH = matchMedia('(hover: none), (pointer: coarse)').matches;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isNarrow = () => innerWidth < 860;

/* =========================================================
   GLSL helpers
   ========================================================= */
const NOISE = /* glsl */`
vec3 mod289(vec3 x){return x - floor(x * (1.0 / 289.0)) * 289.0;}
vec4 mod289(vec4 x){return x - floor(x * (1.0 / 289.0)) * 289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314 * r;}
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float fbm(vec3 p){
  float f = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++){ f += a * snoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return f;
}
`;

const SOFT_POINT_FRAG = /* glsl */`
varying vec3 vColor;
varying float vAlpha;
void main(){
  vec2 uv = gl_PointCoord - 0.5;
  float d = length(uv);
  float a = pow(smoothstep(0.5, 0.0, d), 2.0);
  gl_FragColor = vec4(vColor * a * vAlpha, 1.0);
}
`;

/* =========================================================
   UI (runs with or without WebGL)
   ========================================================= */
const sections = $$('.chapter');
const chapterNames = [];
sections.forEach((s) => {
    const n = s.dataset.chapter;
    const group = n;
    s.dataset.group = group;
    if (!chapterNames.includes(group)) chapterNames.push(group);
});

// Chapter rail
const rail = $('#rail');
chapterNames.forEach((name) => {
    const li = document.createElement('li');
    li.dataset.group = name;
    li.innerHTML = `<button data-cursor><span>${name}</span><i></i></button>`;
    li.querySelector('button').addEventListener('click', () => {
        const target = sections.find((s) => s.dataset.group === name);
        scrollToSection(target);
    });
    rail.appendChild(li);
});

function scrollToSection(el) {
    if (!el) return;
    const top = el.offsetTop + el.offsetHeight / 2 - innerHeight / 2;
    window.scrollTo({ top: Math.max(0, el === sections[0] ? 0 : top), behavior: REDUCED ? 'auto' : 'smooth' });
}
$$('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
        const el = document.querySelector(a.getAttribute('href'));
        if (!el) return;
        e.preventDefault();
        scrollToSection(el);
    });
});

// Local clock
const clockEl = $('#clock');
function updateClock() {
    try {
        clockEl.textContent = new Intl.DateTimeFormat('en-US', {
            hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles',
        }).format(new Date());
    } catch { /* ignore */ }
}
updateClock();
setInterval(updateClock, 15000);

// Split headings into words for reveal animations
$$('.split').forEach((el) => {
    const walk = (node) => {
        [...node.childNodes].forEach((child) => {
            if (child.nodeType === 3) {
                const frag = document.createDocumentFragment();
                child.textContent.split(/(\s+)/).forEach((part) => {
                    if (!part) return;
                    if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
                    const w = document.createElement('span');
                    w.className = 'w';
                    w.innerHTML = `<span>${part}</span>`;
                    frag.appendChild(w);
                });
                child.replaceWith(frag);
            } else if (child.nodeType === 1 && child.tagName !== 'BR') {
                // Wrap whole element (e.g. <em>) as one word so gradients stay intact
                const w = document.createElement('span');
                w.className = 'w';
                const inner = document.createElement('span');
                child.replaceWith(w);
                inner.appendChild(child);
                w.appendChild(inner);
            }
        });
    };
    walk(el);
});

// Panel spotlight that tracks the cursor
$$('.panel').forEach((p) => {
    p.addEventListener('pointermove', (e) => {
        const r = p.getBoundingClientRect();
        p.style.setProperty('--mx', `${e.clientX - r.left}px`);
        p.style.setProperty('--my', `${e.clientY - r.top}px`);
    });
});

// Custom cursor
const cursor = $('.cursor');
const cDot = $('.cursor-dot');
const cRing = $('.cursor-ring');
const cLabel = $('.cursor-label');
const pointer = { x: innerWidth / 2, y: innerHeight / 2, rx: innerWidth / 2, ry: innerHeight / 2 };
let cursorLabel3D = '';
window.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });
window.addEventListener('pointerdown', () => cursor.classList.add('is-down'));
window.addEventListener('pointerup', () => cursor.classList.remove('is-down'));
document.addEventListener('pointerover', (e) => {
    const t = e.target.closest('[data-cursor]');
    cursor.classList.toggle('is-hover', !!t);
    const label = t && t.dataset.cursor;
    setCursorLabel(label || cursorLabel3D);
});
function setCursorLabel(label) {
    cLabel.textContent = label || '';
    cursor.classList.toggle('has-label', !!label);
}
function updateCursor() {
    pointer.rx += (pointer.x - pointer.rx) * 0.18;
    pointer.ry += (pointer.y - pointer.ry) * 0.18;
    cDot.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0)`;
    cRing.style.transform = `translate3d(${pointer.rx}px, ${pointer.ry}px, 0)`;
}

// Magnetic buttons
if (!IS_TOUCH) {
    $$('.magnetic').forEach((el) => {
        el.addEventListener('pointermove', (e) => {
            const r = el.getBoundingClientRect();
            const x = (e.clientX - (r.left + r.width / 2)) * 0.3;
            const y = (e.clientY - (r.top + r.height / 2)) * 0.4;
            gsap.to(el, { x, y, duration: 0.6, ease: 'power3.out' });
        });
        el.addEventListener('pointerleave', () => gsap.to(el, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)' }));
    });
}

// Lightbox
const lightbox = $('#lightbox');
const lbImg = $('img', lightbox);
$$('.cat').forEach((c) => c.addEventListener('click', () => {
    lbImg.src = c.dataset.src;
    lightbox.classList.add('open');
    lightbox.setAttribute('aria-hidden', 'false');
}));
const closeLb = () => { lightbox.classList.remove('open'); lightbox.setAttribute('aria-hidden', 'true'); };
lightbox.addEventListener('click', closeLb);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLb(); });

// Scroll reveals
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
        if (panel.classList.contains('panel')) {
            // No CSS blur here: animating filter re-rasterises the glass panel every frame
            // and caused the worst first-scroll hitches.
            tl.fromTo(panel, { opacity: 0, y: 90, scale: 0.94 },
                { opacity: 1, y: 0, scale: 1, duration: 1.4 }, 0);
        }
        if (words.length) tl.fromTo(words, { yPercent: 115, rotate: 4 }, { yPercent: 0, rotate: 0, duration: 1.3, stagger: 0.06 }, 0.1);
        if (rest.length) tl.fromTo(rest, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 1.1, stagger: 0.05 }, 0.25);
    });
}

// Active chapter tracking
let activeIndex = 0;
function updateActiveSection() {
    const mid = innerHeight / 2;
    let idx = 0;
    for (let i = 0; i < sections.length; i++) {
        const r = sections[i].getBoundingClientRect();
        if (r.top <= mid) idx = i;
    }
    if (idx !== activeIndex || !updateActiveSection.done) {
        activeIndex = idx;
        updateActiveSection.done = true;
        const group = sections[idx].dataset.group;
        $$('#rail li').forEach((li) => li.classList.toggle('active', li.dataset.group === group));
        const navMap = { About: '#about', Education: '#about', Work: '#work', Projects: '#projects', Cats: '#projects', Contact: '#contact' };
        $$('.topnav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === navMap[group]));
    }
}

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

const coordsEl = $('#coords');

if (!renderer) {
    document.body.classList.add('no-webgl');
    finishLoading(false);
    (function loop() { updateCursor(); updateActiveSection(); requestAnimationFrame(loop); })();
} else {
    initWorld();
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
            gsap.fromTo('.hero-reveal', { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 1.6, stagger: 0.12, ease: 'expo.out', delay: withWorld ? 1.1 : 0.1 });
            gsap.fromTo('.topbar, .rail', { opacity: 0 }, { opacity: 1, duration: 1.4, delay: withWorld ? 1.4 : 0.2 });
        }
    };
    if (!loader || !gsap) { done(); return; }
    gsap.to('#loader-bar', { scaleX: 1, duration: 0.4, ease: 'power2.out' });
    gsap.to(loader, { opacity: 0, duration: 0.9, delay: 0.35, ease: 'power2.inOut', onComplete: done });
}

function initWorld() {
    window.__worldStarted = true; // tells the safety net in index.html the engine is booting
    const PR = Math.min(window.devicePixelRatio, isNarrow() ? 1.5 : 2);
    renderer.setPixelRatio(PR);
    renderer.setSize(innerWidth, innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#010207');
    const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 1500);
    camera.position.set(0, 0, 10);

    const uTime = { value: 0 };
    const uReveal = { value: 0 };
    const LIGHT = new THREE.Vector3(-0.55, 0.35, 0.75).normalize();
    const manager = new THREE.LoadingManager();
    const texLoader = new THREE.TextureLoader(manager);
    const billboards = [];
    const spinners = [];

    /* ---------- Nebula skydome ---------- */
    const nebula = new THREE.Mesh(
        new THREE.SphereGeometry(700, 64, 32),
        new THREE.ShaderMaterial({
            side: THREE.BackSide, depthWrite: false,
            uniforms: { uTime },
            vertexShader: /* glsl */`
                varying vec3 vDir;
                void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: NOISE + /* glsl */`
                uniform float uTime;
                varying vec3 vDir;
                void main(){
                  vec3 d = normalize(vDir);
                  float n1 = fbm(d * 1.8 + vec3(0.0, uTime * 0.004, 0.0));
                  float n2 = fbm(d * 3.6 - vec3(uTime * 0.003) + n1 * 0.8);
                  float n3 = fbm(d * 7.0 + n2);
                  vec3 col = vec3(0.002, 0.003, 0.009);
                  col += vec3(0.07, 0.025, 0.20) * smoothstep(-0.15, 0.65, n1) * 1.3;
                  col += vec3(0.00, 0.10, 0.20) * smoothstep(0.0, 0.75, n2) * 1.1;
                  col += vec3(0.24, 0.035, 0.10) * pow(smoothstep(0.15, 0.9, n1 * 0.6 + n2 * 0.6), 2.0);
                  float band = exp(-pow(d.y * 2.6 + n1 * 0.7, 2.0));
                  col += vec3(0.08, 0.07, 0.14) * band * smoothstep(-0.3, 0.6, n3);
                  // dark dust lanes
                  col *= 0.35 + 0.65 * smoothstep(-0.35, 0.35, n3);
                  col *= 0.5 * smoothstep(-0.55, 0.25, n1 + n2 * 0.4) + 0.12;
                  gl_FragColor = vec4(col, 1.0);
                }`,
        }),
    );
    scene.add(nebula);

    /* ---------- Star field ---------- */
    function makeStars(count) {
        const g = new THREE.BufferGeometry();
        const pos = new Float32Array(count * 3);
        const col = new Float32Array(count * 3);
        const size = new Float32Array(count);
        const seed = new Float32Array(count);
        const palette = ['#ffffff', '#cfe3ff', '#ffe2c4', '#bfc8ff', '#ffd1e8', '#a8f0ff'].map((c) => new THREE.Color(c));
        for (let i = 0; i < count; i++) {
            const z = THREE.MathUtils.randFloat(60, -520);
            const r = 14 + Math.pow(Math.random(), 0.7) * 170;
            const a = Math.random() * Math.PI * 2;
            pos[i * 3] = Math.cos(a) * r;
            pos[i * 3 + 1] = Math.sin(a) * r * 0.75;
            pos[i * 3 + 2] = z;
            const c = palette[(Math.random() * palette.length) | 0];
            col.set([c.r, c.g, c.b], i * 3);
            size[i] = Math.random() < 0.04 ? THREE.MathUtils.randFloat(3, 6) : THREE.MathUtils.randFloat(0.6, 2.2);
            seed[i] = Math.random();
        }
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
        g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
        g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
        const m = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: { uTime, uPR: { value: PR }, uStretch: { value: 0 } },
            vertexShader: /* glsl */`
                attribute vec3 aColor; attribute float aSize; attribute float aSeed;
                uniform float uTime; uniform float uPR;
                varying vec3 vColor; varying float vAlpha;
                void main(){
                  vec4 mv = modelViewMatrix * vec4(position, 1.0);
                  gl_Position = projectionMatrix * mv;
                  float tw = 0.55 + 0.45 * sin(uTime * (0.8 + aSeed * 2.5) + aSeed * 60.0);
                  gl_PointSize = clamp(aSize * uPR * (110.0 / -mv.z), 0.0, 48.0);
                  vColor = aColor * (0.5 + tw);
                  vAlpha = smoothstep(0.0, 6.0, -mv.z);
                }`,
            fragmentShader: /* glsl */`
                varying vec3 vColor; varying float vAlpha;
                void main(){
                  vec2 uv = gl_PointCoord - 0.5;
                  float d = length(uv);
                  float core = pow(smoothstep(0.5, 0.0, d), 3.0);
                  float spikes = (max(0.0, 1.0 - abs(uv.x) * 16.0) * max(0.0, 1.0 - abs(uv.y) * 2.0)
                               +  max(0.0, 1.0 - abs(uv.y) * 16.0) * max(0.0, 1.0 - abs(uv.x) * 2.0)) * 0.45;
                  gl_FragColor = vec4(vColor * (core + spikes) * vAlpha, 1.0);
                }`,
        });
        return new THREE.Points(g, m);
    }
    const stars = makeStars(isNarrow() ? 5000 : 11000);
    scene.add(stars);

    // Fine dust that drifts close to the camera path (sense of speed)
    function makeDust(count) {
        const g = new THREE.BufferGeometry();
        const pos = new Float32Array(count * 3);
        const seed = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            pos[i * 3] = THREE.MathUtils.randFloatSpread(40);
            pos[i * 3 + 1] = THREE.MathUtils.randFloatSpread(26);
            pos[i * 3 + 2] = THREE.MathUtils.randFloat(20, -500);
            seed[i] = Math.random();
        }
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
        return new THREE.Points(g, new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: { uTime, uPR: { value: PR } },
            vertexShader: /* glsl */`
                attribute float aSeed; uniform float uTime; uniform float uPR;
                varying vec3 vColor; varying float vAlpha;
                void main(){
                  vec3 p = position;
                  p.x += sin(uTime * 0.2 + aSeed * 30.0) * 0.6;
                  p.y += cos(uTime * 0.17 + aSeed * 20.0) * 0.4;
                  vec4 mv = modelViewMatrix * vec4(p, 1.0);
                  gl_Position = projectionMatrix * mv;
                  gl_PointSize = uPR * (0.6 + aSeed) * (26.0 / -mv.z);
                  vColor = mix(vec3(0.55, 0.8, 1.0), vec3(0.8, 0.7, 1.0), aSeed);
                  vAlpha = smoothstep(0.5, 4.0, -mv.z) * smoothstep(60.0, 20.0, -mv.z) * 0.7;
                }`,
            fragmentShader: SOFT_POINT_FRAG,
        }));
    }
    scene.add(makeDust(isNarrow() ? 1200 : 2600));

    /* ---------- Hero: particle name ---------- */
    const hero = new THREE.Group();
    scene.add(hero);
    let heroPoints = null;
    let heroTextWidth = 8;
    let heroTextHeight = 4;
    const heroUniforms = {
        uTime,
        uProgress: { value: 0 },
        uScatter: { value: 0 },
        uMouse: { value: new THREE.Vector3(99, 99, 0) },
        uMouseStrength: { value: 0 },
        uPR: { value: PR },
        uColorA: { value: new THREE.Color('#8fd8ff') },
        uColorB: { value: new THREE.Color('#c3a6ff') },
        uColorC: { value: new THREE.Color('#ff8fa3') },
    };

    async function buildHeroText() {
        try { await document.fonts.load('800 200px Geist'); } catch { /* fallback font */ }
        const W = 1600, H = 760;
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 ${H * 0.4}px Geist, Inter, Arial, sans-serif`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '-8px';
        ctx.fillText('HANSEN', W / 2, H * 0.28);
        ctx.fillText('YANG', W / 2, H * 0.74);
        const data = ctx.getImageData(0, 0, W, H).data;

        const pts = [];
        const step = 3;
        let minX = W, maxX = 0, minY = H, maxY = 0;
        for (let y = 0; y < H; y += step) {
            for (let x = 0; x < W; x += step) {
                if (data[(y * W + x) * 4 + 3] > 140) {
                    pts.push(x, y);
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        const total = pts.length / 2;
        const target = isNarrow() ? 9000 : 20000;
        const count = Math.min(total, target);
        // random subset
        const idx = Array.from({ length: total }, (_, i) => i);
        for (let i = total - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [idx[i], idx[j]] = [idx[j], idx[i]]; }

        const S = 10 / W; // world units per canvas px
        heroTextWidth = (maxX - minX) * S;
        heroTextHeight = (maxY - minY) * S;
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
        const pos = new Float32Array(count * 3);
        const start = new Float32Array(count * 3);
        const seed = new Float32Array(count);
        const size = new Float32Array(count);
        for (let k = 0; k < count; k++) {
            const i = idx[k];
            const x = pts[i * 2], y = pts[i * 2 + 1];
            pos[k * 3] = (x - cx) * S + (Math.random() - 0.5) * S * step;
            pos[k * 3 + 1] = -(y - cy) * S + (Math.random() - 0.5) * S * step;
            pos[k * 3 + 2] = (Math.random() - 0.5) * 0.15;
            // start: a swirling disc around the camera path
            const a = Math.random() * Math.PI * 2;
            const r = 6 + Math.random() * 26;
            start[k * 3] = Math.cos(a) * r;
            start[k * 3 + 1] = Math.sin(a) * r * 0.6;
            start[k * 3 + 2] = -10 - Math.random() * 40;
            seed[k] = Math.random();
            size[k] = 0.5 + Math.random() * 0.9;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('aStart', new THREE.BufferAttribute(start, 3));
        g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
        g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

        const m = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: heroUniforms,
            vertexShader: NOISE + /* glsl */`
                attribute vec3 aStart; attribute float aSeed; attribute float aSize;
                uniform float uTime, uProgress, uScatter, uPR, uMouseStrength;
                uniform vec3 uMouse, uColorA, uColorB, uColorC;
                varying vec3 vColor; varying float vAlpha;
                void main(){
                  float delay = aSeed * 0.5;
                  float p = clamp((uProgress - delay) / 0.5, 0.0, 1.0);
                  p = 1.0 - pow(1.0 - p, 4.0);

                  // spiral in from the start disc
                  vec3 s = aStart;
                  float ang = (1.0 - p) * 3.5 * (0.5 + aSeed);
                  s.xy = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * s.xy;
                  vec3 pos = mix(s, position, p);

                  // living surface
                  float n = snoise(vec3(position.xy * 0.55, uTime * 0.22 + aSeed * 0.3));
                  pos.z += n * 0.22;
                  pos.xy += vec2(snoise(vec3(position.xy * 1.4, uTime * 0.35)),
                                 snoise(vec3(position.yx * 1.4, uTime * 0.35 + 7.0))) * 0.025;

                  // cursor: push particles away & toward the camera
                  vec2 dm = pos.xy - uMouse.xy;
                  float md = length(dm);
                  float f = smoothstep(1.6, 0.0, md) * uMouseStrength;
                  pos.xy += normalize(dm + 1e-4) * f * (0.55 + aSeed * 0.5);
                  pos.z += f * (1.5 + aSeed * 2.0);

                  // scroll: explode outward and fly past the camera
                  float sc = uScatter * uScatter;
                  vec3 dir = normalize(vec3(position.xy, 0.0) + vec3(0.0, 0.0, 0.001));
                  pos += (dir * (3.0 + aSeed * 14.0) + vec3(0.0, 0.0, 6.0 + aSeed * 18.0)) * sc;

                  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
                  gl_Position = projectionMatrix * mv;
                  gl_PointSize = aSize * uPR * (26.0 / -mv.z) * (1.0 + f * 1.4);

                  float g = clamp(position.x / 9.0 + 0.5 + n * 0.12, 0.0, 1.0);
                  vec3 c = mix(uColorA, uColorB, g);
                  c = mix(c, uColorC, smoothstep(0.55, 1.0, g) * 0.6);
                  c = mix(c, vec3(1.0), f * 0.7);
                  vColor = c * (0.9 + f * 1.6 + (1.0 - p) * 0.6);
                  vAlpha = (0.25 + 0.75 * p) * (1.0 - sc * 0.6) * smoothstep(0.0, 1.5, -mv.z);
                }`,
            fragmentShader: SOFT_POINT_FRAG,
        });
        heroPoints = new THREE.Points(g, m);
        heroPoints.frustumCulled = false;
        hero.add(heroPoints);
        fitHero();
    }
    function fitHero() {
        if (!heroPoints) return;
        const visibleH = 2 * 10 * Math.tan(THREE.MathUtils.degToRad(22.5));
        const visibleW = visibleH * camera.aspect;
        const s = Math.min((visibleW * (isNarrow() ? 0.88 : 0.68)) / heroTextWidth, (visibleH * 0.4) / heroTextHeight);
        hero.scale.setScalar(s);
        // sit the name in the upper-middle of the screen, above the tagline
        hero.position.y = visibleH * (isNarrow() ? 0.17 : 0.15);
    }

    /* ---------- Planets ---------- */
    function makePlanet({ radius, colors, atmo, seed = 0, freq = 1.6, bands = 0, land = 0, ring = null, tilt = 0.3 }) {
        const group = new THREE.Group();
        const body = new THREE.Mesh(
            new THREE.SphereGeometry(radius, 96, 64),
            new THREE.ShaderMaterial({
                uniforms: {
                    uTime, uReveal, uLight: { value: LIGHT },
                    uA: { value: new THREE.Color(colors[0]) },
                    uB: { value: new THREE.Color(colors[1]) },
                    uC: { value: new THREE.Color(colors[2]) },
                    uAtmo: { value: new THREE.Color(atmo) },
                    uSeed: { value: seed }, uFreq: { value: freq }, uBands: { value: bands }, uLand: { value: land },
                },
                vertexShader: /* glsl */`
                    varying vec3 vN; varying vec3 vP; varying vec3 vView; varying float vFade;
                    void main(){
                      vP = normalize(position);
                      vec4 wp = modelMatrix * vec4(position, 1.0);
                      vN = normalize(mat3(modelMatrix) * normal);
                      vView = normalize(cameraPosition - wp.xyz);
                      vFade = smoothstep(140.0, 60.0, distance(cameraPosition, wp.xyz));
                      gl_Position = projectionMatrix * viewMatrix * wp;
                    }`,
                fragmentShader: NOISE + /* glsl */`
                    uniform float uTime, uSeed, uFreq, uBands, uLand, uReveal;
                    uniform vec3 uA, uB, uC, uAtmo, uLight;
                    varying vec3 vN; varying vec3 vP; varying vec3 vView; varying float vFade;
                    void main(){
                      vec3 p = vP * uFreq + uSeed;
                      float n;
                      if (uBands > 0.0) {
                        float w = fbm(p * 1.3 + vec3(uTime * 0.01, 0.0, 0.0));
                        n = sin(vP.y * 9.0 * uBands + w * 3.2) * 0.5 + 0.5;
                        n = mix(n, w * 0.5 + 0.5, 0.35);
                      } else {
                        n = fbm(p + vec3(0.0, 0.0, uTime * 0.006)) * 0.5 + 0.5;
                      }
                      vec3 col = mix(uA, uB, smoothstep(0.3, 0.62, n));
                      col = mix(col, uC, smoothstep(0.62, 0.85, n));
                      float landMask = 0.0;
                      if (uLand > 0.0) {
                        landMask = smoothstep(0.5, 0.53, n);
                        col = mix(uA * (0.7 + 0.6 * fbm(p * 4.0)), mix(uB, uC, smoothstep(0.55, 0.8, n)), landMask);
                        float ice = smoothstep(0.78, 0.92, abs(vP.y));
                        col = mix(col, vec3(0.9, 0.95, 1.0), ice);
                      }
                      vec3 N = normalize(vN);
                      float diff = dot(N, uLight);
                      float light = smoothstep(-0.2, 1.0, diff);
                      vec3 c = col * (0.025 + light * 1.15);
                      // city lights on the night side
                      if (uLand > 0.0) {
                        float city = smoothstep(0.55, 0.9, snoise(vP * 40.0 + uSeed)) * landMask;
                        c += vec3(1.0, 0.6, 0.25) * city * smoothstep(0.1, -0.35, diff) * 1.6;
                      }
                      float fres = pow(1.0 - max(dot(N, normalize(vView)), 0.0), 3.0);
                      c += uAtmo * fres * (0.1 + 0.9 * smoothstep(-0.45, 0.6, diff));
                      gl_FragColor = vec4(c * vFade * uReveal, 1.0);
                    }`,
            }),
        );
        body.rotation.z = tilt;
        group.add(body);
        spinners.push({ obj: body, speed: 0.025 + Math.random() * 0.02 });

        // atmosphere halo
        const halo = new THREE.Mesh(
            new THREE.SphereGeometry(radius * 1.22, 64, 48),
            new THREE.ShaderMaterial({
                side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
                uniforms: { uReveal, uColor: { value: new THREE.Color(atmo) }, uLight: { value: LIGHT } },
                vertexShader: /* glsl */`
                    varying vec3 vN; varying vec3 vV; varying vec3 vWN; varying float vFade;
                    void main(){
                      vFade = smoothstep(140.0, 60.0, distance(cameraPosition, (modelMatrix * vec4(position, 1.0)).xyz));
                      vec4 mv = modelViewMatrix * vec4(position, 1.0);
                      vN = normalize(normalMatrix * normal);
                      vV = normalize(-mv.xyz);
                      vWN = normalize(mat3(modelMatrix) * normal);
                      gl_Position = projectionMatrix * mv;
                    }`,
                fragmentShader: /* glsl */`
                    uniform vec3 uColor; uniform vec3 uLight; uniform float uReveal;
                    varying vec3 vN; varying vec3 vV; varying vec3 vWN; varying float vFade;
                    void main(){
                      float d = clamp(-dot(normalize(vN), normalize(vV)), 0.0, 1.0);
                      float i = pow(smoothstep(0.0, 0.58, d), 2.6);
                      float lit = 0.18 + smoothstep(-0.5, 0.8, dot(-normalize(vWN), uLight));
                      gl_FragColor = vec4(uColor * i * lit * 0.6 * vFade * uReveal, 1.0);
                    }`,
            }),
        );
        group.add(halo);

        if (ring) {
            const inner = radius * ring.inner, outer = radius * ring.outer;
            const r = new THREE.Mesh(
                new THREE.RingGeometry(inner, outer, 160, 1),
                new THREE.ShaderMaterial({
                    side: THREE.DoubleSide, transparent: true, depthWrite: false,
                    uniforms: { uReveal, uColor: { value: new THREE.Color(ring.color) }, uIn: { value: inner }, uOut: { value: outer }, uLight: { value: LIGHT } },
                    vertexShader: /* glsl */`
                        varying vec2 vP; varying float vFade;
                        void main(){
                          vP = position.xy;
                          vFade = smoothstep(140.0, 60.0, distance(cameraPosition, (modelMatrix * vec4(position, 1.0)).xyz));
                          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                        }`,
                    fragmentShader: /* glsl */`
                        uniform vec3 uColor; uniform float uIn, uOut, uReveal;
                        varying vec2 vP; varying float vFade;
                        float h(float x){ return fract(sin(x * 127.1) * 43758.5453); }
                        void main(){
                          float t = (length(vP) - uIn) / (uOut - uIn);
                          float b = 0.5 + 0.5 * sin(t * 70.0 + sin(t * 13.0) * 3.0);
                          b *= 0.55 + 0.45 * sin(t * 23.0 + 1.7);
                          float gap = smoothstep(0.52, 0.54, t) * (1.0 - smoothstep(0.58, 0.6, t));
                          float a = b * smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.85, 1.0, t)) * (1.0 - gap * 0.9);
                          gl_FragColor = vec4(uColor * (0.35 + b * 0.55), a * 0.7 * vFade * uReveal);
                        }`,
                }),
            );
            r.rotation.x = Math.PI / 2 - 0.35;
            r.rotation.y = 0.25;
            group.add(r);
        }
        return group;
    }

    /* ---------- Star (the spark) ---------- */
    function makeStar(radius) {
        const group = new THREE.Group();
        const core = new THREE.Mesh(
            new THREE.SphereGeometry(radius, 96, 64),
            new THREE.ShaderMaterial({
                uniforms: { uTime, uReveal },
                vertexShader: /* glsl */`
                    varying vec3 vP; varying vec3 vN; varying vec3 vV;
                    void main(){
                      vP = normalize(position);
                      vec4 mv = modelViewMatrix * vec4(position, 1.0);
                      vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
                      gl_Position = projectionMatrix * mv;
                    }`,
                fragmentShader: NOISE + /* glsl */`
                    uniform float uTime, uReveal;
                    varying vec3 vP; varying vec3 vN; varying vec3 vV;
                    void main(){
                      float n = fbm(vP * 3.2 + vec3(uTime * 0.12));
                      float n2 = fbm(vP * 9.0 - vec3(uTime * 0.2) + n);
                      vec3 c = mix(vec3(0.9, 0.18, 0.03), vec3(1.5, 0.85, 0.32), smoothstep(-0.4, 0.5, n + n2 * 0.5));
                      float limb = pow(max(dot(normalize(vN), normalize(vV)), 0.0), 0.45);
                      gl_FragColor = vec4(c * (0.35 + 0.75 * limb) * uReveal, 1.0);
                    }`,
            }),
        );
        group.add(core);
        spinners.push({ obj: core, speed: 0.04 });

        const corona = new THREE.Mesh(
            new THREE.PlaneGeometry(radius * 9, radius * 9),
            new THREE.ShaderMaterial({
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
                uniforms: { uTime, uReveal, uR: { value: radius / (radius * 9) } },
                vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: NOISE + /* glsl */`
                    uniform float uTime; uniform float uR; uniform float uReveal;
                    varying vec2 vUv;
                    void main(){
                      vec2 p = vUv - 0.5;
                      float d = length(p);
                      float a = atan(p.y, p.x);
                      float rays = fbm(vec3(cos(a) * 2.5, sin(a) * 2.5, uTime * 0.15 - d * 2.0)) * 0.5 + 0.5;
                      rays = pow(rays, 2.5);
                      float glow = exp(-(d - uR) * 14.0) * smoothstep(uR * 0.92, uR * 1.02, d);
                      float halo = exp(-d * 5.0);
                      vec3 c = vec3(1.0, 0.5, 0.18) * (glow * (0.25 + rays * 1.1) + halo * 0.12);
                      c *= smoothstep(0.5, 0.3, d) * uReveal;
                      gl_FragColor = vec4(c, 1.0);
                    }`,
            }),
        );
        group.add(corona);
        billboards.push(corona);
        return group;
    }

    /* ---------- Black hole ---------- */
    function makeBlackHole() {
        const group = new THREE.Group();
        const R = 2.0;
        const horizon = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), new THREE.MeshBasicMaterial({ color: 0x000000 }));
        group.add(horizon);

        const diskFrag = NOISE + /* glsl */`
            uniform float uTime, uIn, uOut, uLensed;
            varying vec2 vP;
            void main(){
              float r = length(vP);
              float t = clamp((r - uIn) / (uOut - uIn), 0.0, 1.0);
              float a = atan(vP.y, vP.x);
              float rot = uTime * (0.9 / (0.25 + t * 1.6));
              vec2 q = vec2(cos(a - rot), sin(a - rot));
              float n = fbm(vec3(q * (1.2 + r * 0.55), t * 4.0 + uTime * 0.05));
              float streak = fbm(vec3(q * 3.0, r * 3.5));
              float dens = smoothstep(0.0, 0.05, t) * pow(1.0 - t, 1.8) * (0.55 + 0.6 * n + 0.35 * streak);
              vec3 hot = vec3(1.5, 1.15, 0.85);
              vec3 mid = vec3(1.1, 0.4, 0.12);
              vec3 cool = vec3(0.35, 0.07, 0.28);
              vec3 col = mix(hot, mid, smoothstep(0.0, 0.3, t));
              col = mix(col, cool, smoothstep(0.3, 1.0, t));
              float dop = 0.55 + 0.6 * (0.5 + 0.5 * sin(a + 0.4));
              float lensFade = mix(1.0, exp(-t * 4.0), uLensed);
              gl_FragColor = vec4(col * dens * dop * lensFade, 1.0);
            }`;
        const diskVert = /* glsl */`varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

        const disk = new THREE.Mesh(
            new THREE.RingGeometry(R * 1.25, R * 4.6, 256, 8),
            new THREE.ShaderMaterial({
                side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
                uniforms: { uTime, uIn: { value: R * 1.25 }, uOut: { value: R * 4.6 }, uLensed: { value: 0 } },
                vertexShader: diskVert, fragmentShader: diskFrag,
            }),
        );
        disk.rotation.x = -Math.PI / 2 + 0.16;
        group.add(disk);

        // camera-facing "lensed" halo — the light bent over the top & under the hole
        const lens = new THREE.Mesh(
            new THREE.RingGeometry(R * 1.02, R * 2.1, 256, 4),
            new THREE.ShaderMaterial({
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
                uniforms: { uTime, uIn: { value: R * 1.02 }, uOut: { value: R * 2.1 }, uLensed: { value: 1 } },
                vertexShader: diskVert, fragmentShader: diskFrag,
            }),
        );
        group.add(lens);
        billboards.push(lens);

        // soft glow behind
        const glow = new THREE.Mesh(
            new THREE.PlaneGeometry(R * 16, R * 16),
            new THREE.ShaderMaterial({
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
                vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: /* glsl */`
                    varying vec2 vUv;
                    void main(){ float d = length(vUv - 0.5); gl_FragColor = vec4(vec3(0.5, 0.2, 0.45) * exp(-d * 10.0) * 0.25, 1.0); }`,
            }),
        );
        glow.renderOrder = -1;
        group.add(glow);
        billboards.push(glow);
        return group;
    }

    /* ---------- Cat constellation ---------- */
    function makeCatConstellation() {
        const group = new THREE.Group();
        const head = [
            [-1, -0.15], [-1.05, 0.55], [-0.85, 1.35], [-0.38, 0.78], [0.38, 0.78], [0.85, 1.35],
            [1.05, 0.55], [1, -0.15], [0.62, -0.72], [0, -0.92], [-0.62, -0.72],
        ];
        const extras = [[-0.4, 0.12], [0.4, 0.12], [0, -0.28]];
        const whiskers = [
            [[-0.22, -0.36], [-1.35, -0.22]], [[-0.22, -0.46], [-1.3, -0.62]],
            [[0.22, -0.36], [1.35, -0.22]], [[0.22, -0.46], [1.3, -0.62]],
        ];
        const cats = [{ x: -2.3, y: 0.3, s: 1.7, r: 0.12 }, { x: 2.5, y: -0.5, s: 1.35, r: -0.16 }];
        const starPos = [];
        const linePos = [];
        const tf = (c, [x, y]) => {
            const cx = x * c.s, cy = y * c.s;
            const cos = Math.cos(c.r), sin = Math.sin(c.r);
            return [c.x + cx * cos - cy * sin, c.y + cx * sin + cy * cos, (Math.random() - 0.5) * 0.4];
        };
        cats.forEach((c) => {
            const hv = head.map((p) => tf(c, p));
            hv.forEach((p, i) => {
                starPos.push(...p);
                const n = hv[(i + 1) % hv.length];
                linePos.push(...p, ...n);
            });
            extras.forEach((p) => starPos.push(...tf(c, p)));
            whiskers.forEach(([a, b]) => linePos.push(...tf(c, a), ...tf(c, b)));
        });

        const sg = new THREE.BufferGeometry();
        sg.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
        const seeds = new Float32Array(starPos.length / 3).map(() => Math.random());
        sg.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
        const starsMesh = new THREE.Points(sg, new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            uniforms: { uTime, uPR: { value: PR } },
            vertexShader: /* glsl */`
                attribute float aSeed; uniform float uTime; uniform float uPR;
                varying vec3 vColor; varying float vAlpha;
                void main(){
                  vec4 mv = modelViewMatrix * vec4(position, 1.0);
                  gl_Position = projectionMatrix * mv;
                  float tw = 0.7 + 0.3 * sin(uTime * 2.0 + aSeed * 40.0);
                  gl_PointSize = uPR * (5.0 + aSeed * 3.0) * tw * (20.0 / -mv.z);
                  vColor = mix(vec3(1.0, 0.8, 0.55), vec3(0.75, 0.88, 1.0), aSeed) * 1.6;
                  vAlpha = 1.0;
                }`,
            fragmentShader: SOFT_POINT_FRAG,
        }));
        group.add(starsMesh);

        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
        const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({
            color: new THREE.Color('#ffd9a8'), transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        group.add(lines);
        group.userData.lines = lines;
        return group;
    }

    /* ---------- Project ring ---------- */
    const projectSections = $$('.project');
    const ring = new THREE.Group();
    const projectCards = [];
    const RING_R = 6.2;
    const planeGeo = new THREE.PlaneGeometry(4.4, 2.75, 48, 24);
    projectSections.forEach((sec, i) => {
        const uniforms = {
            uTime, uMap: { value: null }, uActive: { value: 0 }, uHover: { value: 0 },
            uImgAspect: { value: 16 / 10 }, uPlaneAspect: { value: 4.4 / 2.75 },
            uContain: { value: sec.dataset.fit === 'contain' ? 1 : 0 },
        };
        texLoader.load(sec.dataset.img, (t) => {
            t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = renderer.capabilities.getMaxAnisotropy();
            uniforms.uMap.value = t;
            uniforms.uImgAspect.value = t.image.width / t.image.height;
        });
        const mat = new THREE.ShaderMaterial({
            transparent: true, side: THREE.DoubleSide, uniforms,
            vertexShader: /* glsl */`
                uniform float uTime, uActive, uHover;
                varying vec2 vUv; varying float vWave;
                void main(){
                  vUv = uv;
                  vec3 p = position;
                  float wave = sin(p.x * 1.6 + uTime * 1.4) * 0.06 * (1.0 - uActive * 0.7);
                  p.z += wave + sin(uv.x * 3.14159) * 0.35 * (1.0 - uActive) + uHover * 0.15;
                  vWave = wave;
                  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
                }`,
            fragmentShader: /* glsl */`
                uniform sampler2D uMap; uniform float uTime, uActive, uHover, uImgAspect, uPlaneAspect, uContain;
                varying vec2 vUv; varying float vWave;
                float rbox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
                void main(){
                  // object-fit: cover (or contain for screenshots that must be shown whole)
                  vec2 uv = vUv - 0.5;
                  if (uContain > 0.5) {
                    if (uImgAspect > uPlaneAspect) uv.y *= uImgAspect / uPlaneAspect; else uv.x *= uPlaneAspect / uImgAspect;
                  } else {
                    if (uImgAspect > uPlaneAspect) uv.x *= uPlaneAspect / uImgAspect; else uv.y *= uImgAspect / uPlaneAspect;
                  }
                  uv += 0.5;
                  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
                  float ab = (1.0 - uActive) * 0.006 + uHover * 0.004;
                  vec3 tex = vec3(texture2D(uMap, uv + vec2(ab, 0.0)).r, texture2D(uMap, uv).g, texture2D(uMap, uv - vec2(ab, 0.0)).b);
                  float scan = 0.9 + 0.1 * sin(vUv.y * 420.0 + uTime * 5.0);
                  float bright = mix(0.16, 0.5, uActive) + uHover * 0.05;
                  vec3 c = tex * bright * mix(scan, 1.0, uActive * 0.8) * inside + vec3(0.01, 0.012, 0.025) * (1.0 - inside);
                  // holographic tint on inactive cards
                  c = mix(c, c * vec3(0.55, 0.8, 1.3), (1.0 - uActive) * 0.6);
                  float d = rbox(vUv - 0.5, vec2(0.5), 0.04);
                  float edge = smoothstep(0.0, -0.006, d) - smoothstep(-0.006, -0.016, d);
                  c += vec3(0.55, 0.82, 1.0) * edge * (0.3 + uActive * 0.9 + uHover * 1.2);
                  float alpha = smoothstep(0.002, -0.002, d) * mix(0.55, 1.0, uActive);
                  gl_FragColor = vec4(c, alpha);
                }`,
        });
        const mesh = new THREE.Mesh(planeGeo, mat);
        const a = (i / projectSections.length) * Math.PI * 2;
        mesh.position.set(Math.sin(a) * RING_R, 0, Math.cos(a) * RING_R);
        mesh.rotation.y = a;
        mesh.userData = { index: i, link: sec.dataset.link, uniforms };
        ring.add(mesh);
        projectCards.push(mesh);
    });

    /* ---------- Place the world ---------- */
    const W = {};
    W.tracy = makePlanet({ radius: 3.2, colors: ['#0b3a6e', '#3f7a4a', '#c9a46a'], atmo: '#6cc4ff', seed: 3.1, freq: 1.5, land: 1, tilt: 0.4 });
    W.tracy.position.set(8.5, -1, -42);
    W.spark = makeStar(2.4);
    W.spark.position.set(-9, 2, -84);
    W.adobe = makePlanet({ radius: 4.2, colors: ['#3a0608', '#c41d2c', '#ff8a5c'], atmo: '#ff5a5f', seed: 7.3, bands: 1.2, ring: { inner: 1.45, outer: 2.4, color: '#ffb0a0' } });
    W.adobe.position.set(-10, -1, -172);
    W.solace = makePlanet({ radius: 2.6, colors: ['#05263a', '#1d8a8a', '#bff3e6'], atmo: '#7af5d8', seed: 1.7, freq: 2.2 });
    W.solace.position.set(8.5, 1, -207);
    W.edusync = makePlanet({ radius: 2.2, colors: ['#1d1a4a', '#4a6cf0', '#ffe08a'], atmo: '#8fa8ff', seed: 5.5, bands: 0.8 });
    W.edusync.position.set(-8, 1.5, -238);
    W.superintro = makePlanet({ radius: 2.0, colors: ['#2a0a3a', '#b03ab8', '#ffb0e0'], atmo: '#ff8fe0', seed: 9.1, freq: 2.0 });
    W.superintro.position.set(8, -1, -266);
    W.inquest = makePlanet({ radius: 1.8, colors: ['#0c1424', '#53627a', '#cfe0ff'], atmo: '#9cc0ff', seed: 2.2, freq: 3.0, ring: { inner: 1.5, outer: 2.0, color: '#cfe0ff' } });
    W.inquest.position.set(-7.5, 1, -292);
    W.berkeley = makePlanet({ radius: 3.6, colors: ['#04163a', '#1f5fc4', '#fdb515'], atmo: '#7fb0ff', seed: 4.4, bands: 1.6, ring: { inner: 1.4, outer: 2.2, color: '#fdd36b' }, tilt: -0.3 });
    W.berkeley.position.set(10, 0, -128);
    W.projects = ring;
    W.cats = makeCatConstellation();
    W.cats.position.set(-6, 1, -390);
    W.blackhole = makeBlackHole();
    W.blackhole.position.set(0, 0, -445);
    Object.values(W).forEach((o) => scene.add(o));
    const worldObjects = [W.tracy, W.spark, W.adobe, W.solace, W.edusync, W.superintro, W.inquest, W.berkeley];

    function placeRing() {
        ring.position.set(isNarrow() ? 0 : 4.2, isNarrow() ? 1.6 : 0, -336);
    }
    placeRing();

    // gentle moons for flavour
    [[W.adobe, 6.5, 0.45, '#ffd2c2'], [W.berkeley, 5.5, 0.4, '#c8d8ff'], [W.tracy, 5.0, 0.35, '#d9d9d9']].forEach(([p, d, r, c]) => {
        const moon = makePlanet({ radius: r, colors: ['#222', c, '#fff'], atmo: c, seed: Math.random() * 10, freq: 4 });
        const pivot = new THREE.Group();
        moon.position.set(d, 0.6, 0);
        pivot.add(moon);
        pivot.rotation.z = 0.2;
        p.add(pivot);
        spinners.push({ obj: pivot, speed: 0.12 });
    });

    /* ---------- Camera keyframes ---------- */
    const KEYS = {};
    function frame(obj, radius, side) {
        const P = obj.position.clone();
        if (isNarrow()) {
            const dist = radius * 3.4 + 9;
            return { pos: P.clone().add(new THREE.Vector3(0, -radius * 0.35, dist)), look: P.clone().add(new THREE.Vector3(0, -radius * 1.05, 0)) };
        }
        const dist = radius * 3.0 + 6.5;
        const off = radius * 1.25 + 1.6;
        return {
            pos: new THREE.Vector3(P.x - side * (radius * 0.9 + 1.5), P.y + radius * 0.3, P.z + dist),
            look: new THREE.Vector3(P.x - side * off, P.y, P.z),
        };
    }
    function buildKeys() {
        KEYS.hero = { pos: new THREE.Vector3(0, 0, 10), look: new THREE.Vector3(0, 0, 0) };
        KEYS.tracy = frame(W.tracy, 3.2, 1);
        KEYS.spark = frame(W.spark, 2.4, -1);
        KEYS.berkeley = frame(W.berkeley, 3.8, 1);
        KEYS.adobe = frame(W.adobe, 4.6, -1);
        KEYS.solace = frame(W.solace, 2.6, 1);
        KEYS.edusync = frame(W.edusync, 2.2, -1);
        KEYS.superintro = frame(W.superintro, 2.0, 1);
        KEYS.inquest = frame(W.inquest, 1.9, -1);
        const front = ring.position.clone().add(new THREE.Vector3(0, 0, RING_R));
        KEYS.projects = isNarrow()
            ? { pos: front.clone().add(new THREE.Vector3(0, 0.6, 13)), look: front.clone().add(new THREE.Vector3(0, -3.2, 0)) }
            : { pos: front.clone().add(new THREE.Vector3(-3.2, 1.1, 7.2)), look: front.clone().add(new THREE.Vector3(-2.1, -0.1, 0)) };
        KEYS.cats = isNarrow()
            ? { pos: W.cats.position.clone().add(new THREE.Vector3(0, -0.5, 13)), look: W.cats.position.clone().add(new THREE.Vector3(0, -2.2, 0)) }
            : { pos: W.cats.position.clone().add(new THREE.Vector3(2.2, 0.2, 10.5)), look: W.cats.position.clone().add(new THREE.Vector3(3.6, -0.2, 0)) };
        KEYS.blackhole = {
            pos: W.blackhole.position.clone().add(new THREE.Vector3(0, 2.4, isNarrow() ? 26 : 17)),
            look: W.blackhole.position.clone().add(new THREE.Vector3(0, isNarrow() ? -4.5 : -2.6, 0)),
        };
    }
    buildKeys();

    // scroll anchors: scroll position at which each section is centred
    let anchors = [];
    function measureAnchors() {
        const max = document.documentElement.scrollHeight - innerHeight;
        anchors = sections
            .map((s, i) => ({
                y: i === 0 ? 0 : clamp(s.offsetTop + s.offsetHeight / 2 - innerHeight / 2, 0, max),
                key: s.dataset.cam,
            }))
            .filter((a) => a.key);
    }
    measureAnchors();

    const goalPos = new THREE.Vector3();
    const goalLook = new THREE.Vector3();
    function cameraGoal(y) {
        let i = 0;
        while (i < anchors.length - 1 && y >= anchors[i + 1].y) i++;
        const a = anchors[i];
        const b = anchors[Math.min(i + 1, anchors.length - 1)];
        const span = Math.max(1, b.y - a.y);
        const t = smooth(0.12, 0.88, (y - a.y) / span);
        const A = KEYS[a.key], B = KEYS[b.key];
        goalPos.lerpVectors(A.pos, B.pos, t);
        goalLook.lerpVectors(A.look, B.look, t);
        // arc upward mid-flight for a more cinematic path
        if (a.key !== b.key) goalPos.y += Math.sin(t * Math.PI) * 2.2;
    }

    /* ---------- Post-processing ---------- */
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(PR);
    composer.setSize(innerWidth, innerHeight);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.85, 0.55, 0.62);
    composer.addPass(bloom);
    const finalPass = new ShaderPass({
        uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAberration: { value: 0.0015 } },
        vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
            uniform sampler2D tDiffuse; uniform float uTime, uAberration;
            varying vec2 vUv;
            float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
            void main(){
              vec2 c = vUv - 0.5;
              float d = length(c);
              vec2 off = c * uAberration * (0.4 + d * 2.5);
              vec3 col;
              col.r = texture2D(tDiffuse, vUv + off).r;
              col.g = texture2D(tDiffuse, vUv).g;
              col.b = texture2D(tDiffuse, vUv - off).b;
              col *= 1.0 - smoothstep(0.4, 1.0, d) * 0.7;
              col += (hash(vUv * 1000.0 + fract(uTime * 7.0) * 100.0) - 0.5) * 0.008;
              gl_FragColor = vec4(max(col, 0.0), 1.0);
            }`,
    });
    composer.addPass(finalPass);
    composer.addPass(new OutputPass());

    /* ---------- Interaction ---------- */
    const mouseNDC = new THREE.Vector2(0, 0);
    const mouseSmooth = new THREE.Vector2(0, 0);
    const raycaster = new THREE.Raycaster();
    const heroPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const tmpV = new THREE.Vector3();
    let hoveredCard = null;
    let pointerInside = false;
    window.addEventListener('pointermove', (e) => {
        mouseNDC.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
        pointerInside = true;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { pointerInside = false; });

    window.addEventListener('click', (e) => {
        if (e.target.closest('a, button, .panel, .topbar, .rail, .lightbox')) return;
        if (hoveredCard) window.open(hoveredCard.userData.link, '_blank', 'noopener');
    });

    /* ---------- Resize ---------- */
    function onResize() {
        camera.aspect = innerWidth / innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(innerWidth, innerHeight);
        composer.setSize(innerWidth, innerHeight);
        bloom.setSize(innerWidth / 2, innerHeight / 2);
        placeRing();
        buildKeys();
        measureAnchors();
        fitHero();
        ScrollTrigger && ScrollTrigger.refresh();
    }
    let resizeT;
    window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(onResize, 120); });
    window.addEventListener('load', measureAnchors);

    /* ---------- Loading ---------- */
    const loaderNum = $('#loader-num');
    const loaderBar = $('#loader-bar');
    let shown = 0;
    let realProgress = 0;
    // textures fill the first 60% of the counter; the GPU warm-up fills the rest
    manager.onProgress = (_, loaded, total) => { realProgress = (loaded / total) * 0.6; };
    const texturesReady = new Promise((res) => { manager.onLoad = res; manager.onError = () => {}; });
    const fontsReady = buildHeroText();
    const minTime = new Promise((res) => setTimeout(res, 1400));
    const counter = setInterval(() => {
        shown += (Math.max(realProgress, 0.15) * 100 - shown) * 0.12;
        loaderNum.textContent = Math.round(shown);
        loaderBar.style.transform = `scaleX(${shown / 100})`;
    }, 30);

    // Warm up the GPU behind the loader: compile every shader (planets are hidden during
    // the hero, so a plain compile() skips them), upload every texture, and draw one frame
    // from each camera stop. Otherwise each of these happens mid-scroll and freezes a frame.
    async function warmUp() {
        const showAll = () => {
            const hidden = [];
            scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
            return hidden;
        };
        let hidden = showAll();
        try {
            if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
            else renderer.compile(scene, camera);
        } catch { renderer.compile(scene, camera); }
        realProgress = 0.85;
        hidden.forEach((o) => { o.visible = false; });
        hidden = showAll();
        projectCards.forEach((m) => { const tex = m.userData.uniforms.uMap.value; if (tex) renderer.initTexture(tex); });
        const reveal = uReveal.value;
        uReveal.value = 1;
        const savedPos = camera.position.clone();
        const savedQuat = camera.quaternion.clone();
        const t0 = performance.now();
        for (const k of Object.values(KEYS)) {
            if (performance.now() - t0 > 1200) break; // slow GPU: don't hold the loader hostage
            camera.position.copy(k.pos);
            camera.lookAt(k.look);
            camera.updateMatrixWorld();
            composer.render();
        }
        camera.position.copy(savedPos);
        camera.quaternion.copy(savedQuat);
        uReveal.value = reveal;
        hidden.forEach((o) => { o.visible = false; });
        realProgress = 0.9;
    }

    // Chrome compiles its own GPU programs the first time it paints each kind of HTML effect
    // (glass panels, big serif titles...), which stalls a frame. Sweep the page once while the
    // loader still covers it, so that happens now instead of on the visitor's first scroll.
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    async function primeDom() {
        const y0 = window.scrollY;
        const max = document.documentElement.scrollHeight - innerHeight;
        const step = innerHeight * 0.9;
        const t0 = performance.now();
        for (let y = step; y < max + step; y += step) {
            if (performance.now() - t0 > 2000) break; // time budget for slow devices
            window.scrollTo(0, Math.min(y, max));
            realProgress = 0.9 + 0.1 * Math.min(1, y / Math.max(1, max));
            await nextFrame();
        }
        window.scrollTo(0, y0);
        await nextFrame();
        // snap the camera back instead of flying home from the end of the page
        started = false;
        lastScroll = window.scrollY;
        velocity = 0;
    }

    Promise.all([texturesReady, fontsReady, minTime]).then(async () => {
        try { await warmUp(); } catch (err) { console.warn('warm-up skipped', err); }
        try { await primeDom(); } catch (err) { console.warn('dom prime skipped', err); }
        clearInterval(counter);
        loaderNum.textContent = '100';
        finishLoading(true, () => {
            if (REDUCED) { heroUniforms.uProgress.value = 1; return; }
            gsap.to(heroUniforms.uProgress, { value: 1, duration: 3.6, ease: 'power2.out' });
        });
    });

    /* ---------- Render loop ---------- */
    const clock = new THREE.Clock();
    const camPos = new THREE.Vector3(0, 0, 10);
    const camLook = new THREE.Vector3(0, 0, 0);
    let lastScroll = window.scrollY;
    let velocity = 0;
    let ringTarget = 0;
    let ringAngle = 0;
    let started = false;
    const projectsIntro = $('.projects-intro');

    // Adaptive quality: if a weak GPU can't hold ~28fps, step the render resolution down.
    // Only ever steps down, so it can't oscillate. Ignores tab switches and the loader.
    // Uses the median frame time so one-off hitches don't trigger it.
    let prCurrent = PR;
    let perfAcc = 0;
    let perfSamples = [];
    function adaptQuality(raw) {
        if (!window.__worldReady || document.hidden || raw > 1 || prCurrent <= 1) return;
        perfAcc += raw;
        perfSamples.push(raw);
        if (perfAcc < 2) return;
        perfSamples.sort((x, y) => x - y);
        const median = perfSamples[perfSamples.length >> 1];
        perfAcc = 0;
        perfSamples = [];
        if (median > 1 / 28) {
            prCurrent = Math.max(1, prCurrent - 0.25);
            renderer.setPixelRatio(prCurrent);
            composer.setPixelRatio(prCurrent);
            renderer.setSize(innerWidth, innerHeight);
            composer.setSize(innerWidth, innerHeight);
        }
    }

    function tick() {
        const raw = clock.getDelta();
        const dt = Math.min(raw, 0.05);
        adaptQuality(raw);
        const t = clock.elapsedTime;
        uTime.value = t;
        finalPass.uniforms.uTime.value = t;

        updateCursor();
        updateActiveSection();
       

        // scroll velocity
        const sy = window.scrollY;
        const v = (sy - lastScroll) / Math.max(dt, 0.001);
        lastScroll = sy;
        velocity += (v - velocity) * 0.08;
        const vn = REDUCED ? 0 : clamp(Math.abs(velocity) / 3500, 0, 1);

        // camera
        cameraGoal(sy);
        if (!started) { camPos.copy(goalPos); camLook.copy(goalLook); started = true; }
        const k = 1 - Math.exp(-dt * (REDUCED ? 14 : 3.0));
        camPos.lerp(goalPos, k);
        camLook.lerp(goalLook, k);
        mouseSmooth.lerp(mouseNDC, 1 - Math.exp(-dt * 3));
        camera.position.copy(camPos);
        camera.position.x += mouseSmooth.x * 0.45;
        camera.position.y += mouseSmooth.y * 0.3;
        camera.lookAt(camLook);
        camera.fov = 45 + vn * 14;
        camera.updateProjectionMatrix();
        nebula.position.copy(camera.position);
        finalPass.uniforms.uAberration.value = 0.0012 + vn * 0.014;
        bloom.strength = 0.85 + vn * 0.5;
        const coords = `${(Math.abs(camera.position.z - 10) / 100).toFixed(3)} LY`;
        if (coords !== coordsEl.textContent) coordsEl.textContent = coords;

        // hero
        const heroScatter = clamp(sy / (innerHeight * 0.85), 0, 1);
        heroUniforms.uScatter.value = heroScatter;
        hero.visible = heroScatter < 0.999;
        uReveal.value = smooth(0.05, 0.6, heroScatter);
        worldObjects.forEach((o) => { o.visible = uReveal.value > 0.002; });
        raycaster.setFromCamera(mouseNDC, camera);
        if (heroPoints && hero.visible && pointerInside && !IS_TOUCH) {
            if (raycaster.ray.intersectPlane(heroPlane, tmpV)) {
                hero.worldToLocal(tmpV);
                heroUniforms.uMouse.value.lerp(tmpV, 1 - Math.exp(-dt * 10));
            }
            heroUniforms.uMouseStrength.value += (1 - heroScatter - heroUniforms.uMouseStrength.value) * 0.1;
        } else {
            heroUniforms.uMouseStrength.value *= 0.92;
        }
        hero.rotation.y = mouseSmooth.x * 0.12;
        hero.rotation.x = -mouseSmooth.y * 0.08;

        // planets spin
        spinners.forEach((s) => { s.obj.rotation.y += dt * s.speed; });
        billboards.forEach((b) => b.quaternion.copy(camera.quaternion));
        W.cats.userData.lines.material.opacity = 0.22 + 0.12 * Math.sin(t * 1.3);
        W.cats.rotation.y = Math.sin(t * 0.2) * 0.15;

        // project ring: rotate the active project to the front
        let active = -1;
        const mid = innerHeight / 2;
        projectSections.forEach((s, i) => {
            const r = s.getBoundingClientRect();
            if (r.top < mid && r.bottom > mid) active = i;
        });
        const introRect = projectsIntro.getBoundingClientRect();
        if (active === -1 && introRect.top < mid && introRect.bottom > mid) active = -0.5; // spin slowly while introducing
        if (active >= 0) ringTarget = -active * (Math.PI * 2 / projectSections.length);
        if (active === -0.5) ringTarget -= dt * 0.15;
        ringAngle += (ringTarget - ringAngle) * (1 - Math.exp(-dt * 3.5));
        ring.rotation.y = ringAngle;
        ring.rotation.x = Math.sin(t * 0.3) * 0.03;

        // hover on cards
        let hit = null;
        const ringOnScreen = Math.abs(camera.position.z - ring.position.z) < 40;
        if (ringOnScreen && pointerInside && !IS_TOUCH) {
            const hits = raycaster.intersectObjects(projectCards, false);
            if (hits.length && hits[0].object.userData.index === active) hit = hits[0].object;
        }
        if (hit !== hoveredCard) {
            hoveredCard = hit;
            cursorLabel3D = hit ? 'open' : '';
            if (!document.querySelector('[data-cursor]:hover')) setCursorLabel(cursorLabel3D);
        }
        projectCards.forEach((m) => {
            const u = m.userData.uniforms;
            const isActive = m.userData.index === active ? 1 : 0;
            u.uActive.value += (isActive - u.uActive.value) * (1 - Math.exp(-dt * 4));
            u.uHover.value += ((m === hoveredCard ? 1 : 0) - u.uHover.value) * (1 - Math.exp(-dt * 8));
        });

        composer.render();
        requestAnimationFrame(tick);
    }
    tick();
}
