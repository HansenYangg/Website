import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { NOISE, WATER } from './glsl.js';
import { floorHeight } from './environment.js';

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const y = (meters) => -meters / 12;
// a creature stays switched on this far (world units) beyond its depth band; the zone fade hides it there
const nearBand = (camY, band, m = 34) => camY < band[0] + m && camY > band[1] - m;

/* =========================================================
   Species catalogue (rarer the deeper you go)
   ========================================================= */
export const SPECIES = [
    { id: 'sardine', name: 'Sardine school', rarity: 'common', range: '0 – 200 m' , fact: "Schools of millions move as one, turning together in milliseconds to confuse predators." },
    { id: 'greatwhite', name: 'Great white shark', rarity: 'rare', range: '50 – 250 m' , fact: "Can sense a single drop of blood in 100 litres of water, and breach clear out of the sea when hunting." },
    { id: 'hammerhead', name: 'Hammerhead school', rarity: 'uncommon', range: '250 – 520 m' , fact: "That wide head works like a metal detector, sweeping the seafloor for electrical signals." },
    { id: 'jelly', name: 'Moon jellyfish', rarity: 'common', range: '200 – 1,000 m' , fact: "No brain, no heart, no bones, and around for over 500 million years." },
    { id: 'manta', name: 'Manta ray', rarity: 'uncommon', range: '300 – 750 m' , fact: "Has the largest brain-to-body ratio of any fish and can recognise itself in a mirror." },
    { id: 'sperm', name: 'Sperm whale', rarity: 'epic', range: '~1,800 m', fact: "Holds its breath for 90 minutes to hunt giant squid at 2,000 m by sonar. Its clicks are the loudest sound made by any animal." },
    { id: 'siphon', name: 'Siphonophore', rarity: 'uncommon', range: '1,500 – 2,500 m' , fact: "Not one animal but a colony of clones; some are longer than a blue whale." },
    { id: 'angler', name: 'Anglerfish', rarity: 'rare', range: '~3,200 m' , fact: "The glowing lure is full of bioluminescent bacteria the fish farms for life." },
    { id: 'comb', name: 'Comb jelly', rarity: 'uncommon', range: '4,000 – 5,400 m' , fact: "The rainbow is not bioluminescence; it's light diffracting off rows of beating cilia." },
    { id: 'atolla', name: 'Atolla jellyfish', rarity: 'uncommon', range: '5,000 – 7,800 m' , fact: "When attacked, it flashes a wheel of blue light like a burglar alarm to summon bigger predators." },
    { id: 'squid', name: 'Giant squid', rarity: 'epic', range: '~5,700 m' , fact: "Has the largest eyes in the animal kingdom, as big as dinner plates." },
    { id: 'snail', name: 'Hadal snailfish', rarity: 'rare', range: '7,000 – 8,200 m' , fact: "The deepest fish ever filmed, at 8,336 m, where the pressure is 800 times that at the surface." },
    { id: 'dumbo', name: 'Dumbo octopus', rarity: 'epic', range: '~7,500 m' , fact: "Flaps its ear-like fins to hover, and swallows its prey whole." },
    { id: 'tubeworm', name: 'Giant tube worms', rarity: 'epic', range: '~10,900 m' , fact: "No mouth and no gut: bacteria inside them turn volcanic chemicals into food." },
    { id: 'megalodon', name: 'Megalodon', rarity: 'legendary', range: '~1,000 m · extinct (officially)', fact: "Up to 18 m long with a bite five times stronger than a great white's. It vanished 3.6 million years ago... probably." },
    { id: 'leviathan', name: 'Abyssal leviathan', rarity: 'legendary', range: 'Challenger Deep · only some dives' , fact: "Every ocean has a legend of something vast in the dark. This is the one that's real." },
];

/* =========================================================
   Helpers
   ========================================================= */
function finGeometry(verts) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((verts.length / 3) * 2).fill(0), 2));
    g.computeVertexNormals();
    return g;
}
function lathe(profile, segments, rotate = true) {
    const g = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segments);
    if (rotate) g.rotateX(Math.PI / 2); // axis along +z (nose forward)
    return g;
}
function shapeGeometry(points) {
    const s = new THREE.Shape();
    s.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i += 3) s.bezierCurveTo(...points[i], ...points[i + 1], ...points[i + 2]);
    const g = new THREE.ShapeGeometry(s, 16);
    return g.toNonIndexed();
}

/* =========================================================
   Fish schools (sardines / lanternfish / snailfish)
   ========================================================= */
function fishGeometry(kind) {
    const profiles = {
        sardine: [[0, -1], [0.1, -0.86], [0.26, -0.5], [0.33, -0.1], [0.31, 0.3], [0.22, 0.66], [0.09, 0.92], [0, 1]],
        lantern: [[0, -1], [0.1, -0.85], [0.26, -0.45], [0.34, -0.05], [0.36, 0.35], [0.3, 0.7], [0.15, 0.93], [0, 1]],
        snail: [[0, -1.4], [0.05, -1.2], [0.12, -0.8], [0.26, -0.2], [0.42, 0.25], [0.45, 0.55], [0.34, 0.85], [0.14, 1], [0, 1.04]],
    };
    let body = lathe(profiles[kind], 10);
    body.scale(kind === 'snail' ? 0.75 : 0.5, 1, 1);
    body = body.toNonIndexed();
    const tail = kind === 'snail' ? 0.22 : 0.5;
    const tz = kind === 'snail' ? -1.3 : -0.9;
    const parts = [body,
        finGeometry([0, 0, tz, 0, tail, tz - 0.6, 0, 0, tz - 0.36, 0, 0, tz, 0, 0, tz - 0.36, 0, -tail, tz - 0.6])];
    if (kind !== 'snail') parts.push(finGeometry([0, 0.3, 0.15, 0, 0.55, -0.25, 0, 0.28, -0.5]));
    return mergeGeometries(parts);
}

const FISH_FRAG = {
    sardine: /* glsl */`
        vec3 belly = vec3(0.86, 0.9, 0.95);
        vec3 back = vec3(0.1, 0.27, 0.42);
        vec3 albedo = mix(belly, back, smoothstep(-0.05, 0.22, vLocal.y));
        albedo *= 1.0 - 0.25 * smoothstep(0.02, 0.0, abs(vLocal.y - 0.06)) * step(-0.6, vLocal.z);
        vec3 V = normalize(cameraPosition - vW);
        vec3 c = shadeWater(albedo * vTint, n, vW);
        vec3 R = reflect(-normalize(vec3(0.25, 1.0, 0.35)), n);
        float spec = pow(max(dot(R, V), 0.0), 18.0) * sunAt(vW.y);
        float fres = pow(1.0 - abs(dot(n, V)), 3.0);
        c += vec3(0.75, 0.95, 1.0) * spec * 2.4 + vec3(0.4, 0.8, 1.0) * fres * 0.25 * sunAt(vW.y);
        c += lampLight(vW, n) * spec * 3.0;
        vec3 emissive = vec3(0.0);
        float alpha = 1.0;`,
    lantern: /* glsl */`
        vec3 albedo = vec3(0.07, 0.08, 0.1);
        vec3 c = shadeWater(albedo, n, vW);
        float row = step(vLocal.y, -0.06) * step(-0.24, vLocal.y);
        float spots = smoothstep(0.16, 0.05, abs(fract(vLocal.z * 4.0 + 0.5) - 0.5)) * row * step(-0.75, vLocal.z);
        float eye = smoothstep(0.09, 0.05, length(vLocal.yz - vec2(0.08, 0.72)));
        vec3 emissive = vec3(0.25, 0.75, 1.0) * spots * (1.6 + 0.6 * sin(uTime * 2.0 + aPhaseV)) + vec3(0.6, 0.9, 1.0) * eye * 0.5;
        float alpha = 1.0;`,
    snail: /* glsl */`
        vec3 V = normalize(cameraPosition - vW);
        float fres = pow(1.0 - abs(dot(n, V)), 2.0);
        vec3 albedo = vec3(0.95, 0.78, 0.8);
        vec3 c = shadeWater(albedo, n, vW) + albedo * 0.06;
        vec3 emissive = vec3(1.0, 0.72, 0.8) * (fres * 0.9 + 0.08) * (0.5 + uLamp);
        float eye = smoothstep(0.07, 0.03, length(vec2(abs(vLocal.x) - 0.2, vLocal.y - 0.12) ) ) * step(0.6, vLocal.z);
        c = mix(c, vec3(0.02), eye);
        float alpha = 0.55 + fres * 0.45;`,
};

class School {
    constructor({ U, kind, count, band, size, speed, spread, species }) {
        this.kind = kind;
        this.count = count;
        this.band = band; // [yTop, yBottom]
        this.speed = speed;
        this.species = species;
        this.seed = Math.random() * 100;
        const geo = fishGeometry(kind);
        const phase = new Float32Array(count);
        const tint = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            phase[i] = Math.random() * 6.28;
            const k = rand(0.85, 1.1);
            tint.set([k, k * rand(0.95, 1.05), k], i * 3);
        }
        geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
        geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
        const transparent = kind === 'snail';
        const mat = new THREE.ShaderMaterial({
            side: THREE.DoubleSide, transparent, depthWrite: !transparent,
            uniforms: { ...U, uWiggle: { value: kind === 'snail' ? 0.25 : 0.2 }, uSpeed: { value: kind === 'snail' ? 5 : 14 } },
            vertexShader: /* glsl */`
                attribute float aPhase; attribute vec3 aTint;
                uniform float uWiggle, uSpeed, uTime;
                varying vec3 vN; varying vec3 vW; varying vec3 vLocal; varying vec3 vTint; varying float aPhaseV;
                void main(){
                  vec3 p = position;
                  float k = clamp((0.9 - p.z) / 2.4, 0.0, 1.0);
                  float s = uTime * uSpeed + aPhase - p.z * 2.6;
                  p.x += sin(s) * uWiggle * k * k;
                  vec3 nn = normal + vec3(cos(s) * uWiggle * k * 1.6, 0.0, 0.0);
                  vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.0);
                  vW = w.xyz; vLocal = position; vTint = aTint; aPhaseV = aPhase;
                  vN = normalize(mat3(modelMatrix * instanceMatrix) * nn);
                  gl_Position = projectionMatrix * viewMatrix * w;
                }`,
            fragmentShader: /* glsl */`
                ${WATER}
                varying vec3 vN; varying vec3 vW; varying vec3 vLocal; varying vec3 vTint; varying float aPhaseV;
                void main(){
                  vec3 n = normalize(vN);
                  if (!gl_FrontFacing) n = -n;
                  ${FISH_FRAG[kind]}
                  vec3 col = fogWater(c + emissive, vW);
                  gl_FragColor = vec4(col, alpha * (1.0 - fogAmount(vW) * (alpha < 1.0 ? 0.6 : 0.0)));
                }`,
        });
        this.mesh = new THREE.InstancedMesh(geo, mat, count);
        this.mesh.frustumCulled = false;
        this.pos = new Float32Array(count * 3);
        this.vel = new Float32Array(count * 3);
        this.slot = new Float32Array(count * 3);
        this.scale = new Float32Array(count);
        this.dir = new Float32Array(count * 3);   // heading each fish last faced
        for (let i = 0; i < count; i++) {
            this.dir[i * 3 + 2] = 1;
            // slots inside a flattened ellipsoid
            let sx, sy, sz;
            do { sx = rand(-1, 1); sy = rand(-1, 1); sz = rand(-1, 1); } while (sx * sx + sy * sy + sz * sz > 1);
            this.slot.set([sx * spread[0], sy * spread[1], sz * spread[2]], i * 3);
            this.pos.set([sx * spread[0], band[0] + sy * spread[1], sz * spread[2] - 10], i * 3);
            this.scale[i] = size * rand(0.8, 1.2);
        }
        this.center = new THREE.Vector3(0, band[0], -10);
        this.prevCenter = this.center.clone();
        this.dummy = new THREE.Object3D();
        this.focus = new THREE.Vector3();
        this.radius = Math.max(...spread);
        this.object = this.mesh;
        this.update(0, 0.016, { camY: band[0], mouse: new THREE.Vector3(0, 9999, 0) });
    }
    update(t, dt, ctx) {
        const [top, bottom] = this.band;
        const near = nearBand(ctx.camY, this.band);
        this.mesh.visible = near;
        if (!near) return;
        const s = this.seed;
        const cy = clamp(ctx.camY - 1.5, bottom, top);
        this.prevCenter.copy(this.center);
        this.center.set(
            (ctx.side ?? 1) * 8 + Math.sin(t * 0.09 * this.speed + s) * 6,
            cy + Math.sin(t * 0.17 + s) * 2.2,
            -9 + Math.cos(t * 0.07 * this.speed + s * 2) * 7,
        );
        const hx = this.center.x - this.prevCenter.x;
        const hz = this.center.z - this.prevCenter.z;
        const yaw = Math.atan2(hx, hz);
        const cs = Math.cos(yaw), sn = Math.sin(yaw);
        const step = Math.min(dt, 0.05);
        const m = ctx.mouse;
        const maxV = 4.5 * this.speed;
        const mat = this.mesh.instanceMatrix.array;
        for (let i = 0; i < this.count; i++) {
            const i3 = i * 3;
            const ox = this.slot[i3], oy = this.slot[i3 + 1], oz = this.slot[i3 + 2];
            const tx = this.center.x + ox * cs + oz * sn + Math.sin(t * 0.8 + i) * 0.3;
            const ty = this.center.y + oy + Math.sin(t * 0.6 + i * 0.7) * 0.2;
            const tz = this.center.z - ox * sn + oz * cs;
            let vx = this.vel[i3], vy = this.vel[i3 + 1], vz = this.vel[i3 + 2];
            const px = this.pos[i3], py = this.pos[i3 + 1], pz = this.pos[i3 + 2];
            vx += ((tx - px) * 1.6 + hx / Math.max(step, 1e-3) * 0.4 - vx) * step * 2.2;
            vy += ((ty - py) * 1.6 - vy) * step * 2.2;
            vz += ((tz - pz) * 1.6 + hz / Math.max(step, 1e-3) * 0.4 - vz) * step * 2.2;
            // flee from the predator
            if (this.predator && this.predator.object.visible) {
                const P = this.predator.object.position;
                const qx = px - P.x, qy = py - P.y, qz = pz - P.z;
                const q2 = qx * qx + qy * qy + qz * qz;
                if (q2 < 30) { const f = (30 - q2) * 0.9 * step / Math.sqrt(q2 + 0.01); vx += qx * f; vy += qy * f; vz += qz * f; }
            }
            // scatter away from the cursor
            const dx = px - m.x, dy = py - m.y, dz = pz - m.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < 9) {
                const f = (9 - d2) * 2.2 * step / Math.sqrt(d2 + 0.01);
                vx += dx * f * 6; vy += dy * f * 6; vz += dz * f * 6;
            }
            const sp = Math.hypot(vx, vy, vz);
            if (sp > maxV) { vx *= maxV / sp; vy *= maxV / sp; vz *= maxV / sp; }
            this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
            const nx = px + vx * step, ny = py + vy * step, nz = pz + vz * step;
            this.pos[i3] = nx; this.pos[i3 + 1] = ny; this.pos[i3 + 2] = nz;
            // face along the velocity: the same matrix Object3D.lookAt + updateMatrix builds, written directly
            let zx = this.dir[i3], zy = this.dir[i3 + 1], zz = this.dir[i3 + 2];
            if (sp > 0.05) { zx = vx / sp; zy = vy / sp; zz = vz / sp; this.dir[i3] = zx; this.dir[i3 + 1] = zy; this.dir[i3 + 2] = zz; }
            let xl = Math.hypot(zz, zx);
            if (xl === 0) { zz += 0.0001; const zl = Math.hypot(zx, zy, zz); zx /= zl; zy /= zl; zz /= zl; xl = Math.hypot(zz, zx); }
            const xx = zz / xl, xz = -zx / xl;                       // x = normalize(up × z), up = +y
            const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;   // y = z × x
            const sc = this.scale[i], e = mat, o = i * 16;
            e[o] = xx * sc; e[o + 1] = 0; e[o + 2] = xz * sc; e[o + 3] = 0;
            e[o + 4] = yx * sc; e[o + 5] = yy * sc; e[o + 6] = yz * sc; e[o + 7] = 0;
            e[o + 8] = zx * sc; e[o + 9] = zy * sc; e[o + 10] = zz * sc; e[o + 11] = 0;
            e[o + 12] = nx; e[o + 13] = ny; e[o + 14] = nz; e[o + 15] = 1;
        }
        this.mesh.instanceMatrix.needsUpdate = true;
        this.focus.copy(this.center);
    }
}

/* =========================================================
   Jellyfish
   ========================================================= */
function makeJellyfish(U, { color, color2, size, flash = 0 }) {
    const group = new THREE.Group();
    const phase = Math.random() * 6.28;
    const uniforms = { ...U, uPhase: { value: phase }, uColor: { value: new THREE.Color(color) }, uColor2: { value: new THREE.Color(color2) }, uFlash: { value: flash } };
    const bell = new THREE.Mesh(
        new THREE.SphereGeometry(1, 48, 20, 0, Math.PI * 2, 0, Math.PI * 0.55),
        new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms,
            vertexShader: /* glsl */`
                uniform float uTime, uPhase;
                varying vec3 vN; varying vec3 vW; varying vec3 vLocal;
                void main(){
                  vec3 p = position;
                  float pulse = sin(uTime * 1.7 + uPhase);
                  float rim = 1.0 - clamp(p.y, 0.0, 1.0);
                  p.xz *= 1.0 - 0.17 * max(pulse, 0.0) * rim - 0.04 * pulse;
                  p.y *= 0.72 + 0.1 * pulse;
                  float ang = atan(p.z, p.x);
                  p.y -= rim * rim * rim * 0.09 * sin(ang * 16.0 + uTime * 2.2);
                  vLocal = position;
                  vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
                  vN = normalize(mat3(modelMatrix) * normal);
                  gl_Position = projectionMatrix * viewMatrix * w;
                }`,
            fragmentShader: /* glsl */`
                ${WATER}
                uniform vec3 uColor, uColor2; uniform float uFlash, uPhase;
                varying vec3 vN; varying vec3 vW; varying vec3 vLocal;
                void main(){
                  vec3 V = normalize(cameraPosition - vW);
                  float fres = pow(1.0 - abs(dot(normalize(vN), V)), 2.2);
                  float ang = atan(vLocal.z, vLocal.x);
                  float canals = smoothstep(0.92, 1.0, cos(ang * 8.0)) * 0.35;
                  float gonad = smoothstep(0.55, 0.8, vLocal.y) * smoothstep(0.2, 0.9, 0.5 + 0.5 * cos(ang * 4.0)) * 0.8;
                  vec3 c = uColor * (0.12 + fres * 1.1 + canals) + uColor2 * gonad;
                  c += uColor * lampLight(vW, normalize(vN)) * 0.6;
                  // Atolla's 'burglar alarm': a wheel of blue light chasing around the rim
                  float ring = smoothstep(0.09, 0.0, abs(vLocal.y - 0.2));
                  float chase = pow(0.5 + 0.5 * sin(ang * 2.0 - uTime * 7.0 + uPhase), 10.0);
                  float burst = smoothstep(0.6, 1.0, sin(uTime * 0.45 + uPhase));
                  c += vec3(0.25, 0.6, 1.0) * ring * (chase * 3.0 * burst + 0.25) * uFlash;
                  float vis = 1.0 - fogAmount(vW);
                  gl_FragColor = vec4(c * vis * (0.55 + sunAt(vW.y) * 0.3), 1.0);
                }`,
        }),
    );
    bell.scale.setScalar(size);
    group.add(bell);

    // tentacles + oral arms (one line set, animated in the shader)
    const strands = [];
    const T = 26;
    for (let s = 0; s < 18; s++) strands.push({ ang: (s / 18) * Math.PI * 2, oral: 0 });
    for (let s = 0; s < 5; s++) strands.push({ ang: (s / 5) * Math.PI * 2 + 0.3, oral: 1 });
    const pos = [], aT = [], aAng = [], aOral = [];
    strands.forEach(({ ang, oral }) => {
        for (let i = 0; i < T - 1; i++) {
            [i, i + 1].forEach((k) => { pos.push(0, 0, 0); aT.push(k / (T - 1)); aAng.push(ang); aOral.push(oral); });
        }
    });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    lg.setAttribute('aT', new THREE.Float32BufferAttribute(aT, 1));
    lg.setAttribute('aAng', new THREE.Float32BufferAttribute(aAng, 1));
    lg.setAttribute('aOral', new THREE.Float32BufferAttribute(aOral, 1));
    const lines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { ...uniforms, uSize: { value: size } },
        vertexShader: /* glsl */`
            uniform float uTime, uPhase, uSize;
            attribute float aT; attribute float aAng; attribute float aOral;
            varying float vT; varying vec3 vW; varying float vOral;
            void main(){
              float pulse = sin(uTime * 1.7 + uPhase);
              float r = (aOral > 0.5 ? 0.18 : 0.95 * (1.0 - 0.17 * max(pulse, 0.0))) * (1.0 - aT * 0.25);
              float len = aOral > 0.5 ? 2.6 : 4.2;
              vec3 p = vec3(cos(aAng) * r, -0.02 - aT * len, sin(aAng) * r);
              float lag = uTime * 1.7 + uPhase - aT * 3.2;
              float amp = aOral > 0.5 ? 0.5 : 0.32;
              p.x += sin(lag + aAng * 3.0) * amp * aT + sin(uTime * 0.6 + aAng) * aT * aT * 0.5;
              p.z += cos(lag * 0.8 + aAng * 2.0) * amp * aT;
              p.y += max(pulse, 0.0) * aT * 0.25;
              vT = aT; vOral = aOral;
              vec4 w = modelMatrix * vec4(p * uSize, 1.0); vW = w.xyz;
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform vec3 uColor, uColor2;
            varying float vT; varying vec3 vW; varying float vOral;
            void main(){
              vec3 c = mix(uColor, uColor2, vOral) * (1.0 - vT) * (vOral > 0.5 ? 0.7 : 0.45);
              gl_FragColor = vec4(c * (1.0 - fogAmount(vW)), 1.0);
            }`,
    }));
    lines.frustumCulled = false;
    group.add(lines);
    group.userData.phase = phase;
    return group;
}

class JellyBloom {
    constructor(U, count) {
        this.species = 'jelly';
        this.object = new THREE.Group();
        this.items = [];
        const palettes = [['#cfe9ff', '#ffb6e6'], ['#bfa8ff', '#ff9ee0'], ['#9ff4ff', '#c9b5ff'], ['#ffc49a', '#ff7a7a'], ['#d8fbff', '#9fffe0']];
        for (let i = 0; i < count; i++) {
            const [c1, c2] = palettes[i % palettes.length];
            const j = makeJellyfish(U, { color: c1, color2: c2, size: rand(0.6, 1.25) });
            const side = i % 2 ? 1 : -1;
            j.position.set(side * rand(5, 17), rand(y(1050), y(210)), rand(-30, -4));
            j.rotation.set(rand(-0.25, 0.25), rand(0, 6), rand(-0.25, 0.25));
            j.userData.drift = rand(0.15, 0.35);
            this.object.add(j);
            this.items.push(j);
        }
        this.focus = new THREE.Vector3();
        this.radius = 2.5;
        this.band = [y(210), y(1050)];
    }
    update(t, dt, ctx) {
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        let best = Infinity;
        this.items.forEach((j) => {
            const pulse = Math.max(0, Math.sin(t * 1.7 + j.userData.phase));
            j.position.y += (j.userData.drift * 0.2 + pulse * 0.5 * j.userData.drift) * dt;
            if (j.position.y > y(200)) j.position.y = y(1050);
            const d = Math.abs(j.position.y - ctx.camY) + Math.abs(j.position.x) * 0.1;
            if (d < best) { best = d; this.focus.copy(j.position); }
        });
    }
}

/* =========================================================
   Manta ray
   ========================================================= */
function makeManta(U) {
    const geo = new THREE.PlaneGeometry(8, 8, 64, 48);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { ...U, uPhase: { value: Math.random() * 6 } },
        vertexShader: /* glsl */`
            uniform float uTime, uPhase;
            varying vec2 vUv; varying vec3 vW; varying float vTop;
            void main(){
              vUv = uv;
              vec3 p = position;
              float sx = p.x / 4.0;
              float q = 1.0 - uv.y;
              float flap = sin(uTime * 1.25 + uPhase - abs(sx) * 1.4 - q * 0.6);
              p.y += flap * pow(abs(sx), 1.5) * 1.7;
              p.y += sin(uTime * 1.25 + uPhase - q * 3.0) * 0.12;
              p.y -= pow(abs(sx), 2.0) * 0.4;
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
              vec3 upW = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
              vTop = dot(upW, cameraPosition - w.xyz);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            varying vec2 vUv; varying vec3 vW; varying float vTop;
            void main(){
              float s = vUv.x * 2.0 - 1.0;
              float q = 1.0 - vUv.y;
              float body = q / 0.6;
              float w = 0.0;
              if (q < 0.6) {
                float lead = pow(clamp(body / 0.48, 0.0, 1.0), 0.55);
                float trail = pow(clamp((1.0 - body) / 0.52, 0.0, 1.0), 0.9);
                w = min(lead, trail) * 0.98;
                // pointed wing tips swept back
                w *= 1.0 - 0.18 * smoothstep(0.35, 0.0, abs(body - 0.5));
              }
              float tail = (q >= 0.55) ? 0.02 * (1.0 - (q - 0.55) / 0.45) : 0.0;
              float horns = step(q, 0.07) * step(0.09, abs(s)) * step(abs(s), 0.19);
              if (abs(s) > max(w, tail) && horns < 0.5) discard;
              vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
              if (dot(n, cameraPosition - vW) < 0.0) n = -n;
              vec3 top = vec3(0.07, 0.09, 0.12);
              float blotch = smoothstep(0.3, 0.0, length(vec2(abs(s) - 0.38, (q - 0.22) * 2.0)));
              top = mix(top, vec3(0.45, 0.5, 0.52), blotch * 0.7);
              vec3 belly = vec3(0.82, 0.86, 0.88) * (1.0 - smoothstep(0.85, 0.98, abs(s) / max(w, 0.01)) * 0.4);
              vec3 albedo = vTop > 0.0 ? top : belly;
              vec3 c = shadeWater(albedo, n, vW);
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
}

class Mantas {
    constructor(U) {
        this.species = 'manta';
        this.object = new THREE.Group();
        this.items = [0, 1].map((i) => {
            const m = makeManta(U);
            m.userData = { r: rand(14, 20), cy: i ? y(640) : y(380), speed: rand(0.07, 0.1) * (i ? -1 : 1), off: rand(0, 6) };
            this.object.add(m);
            return m;
        });
        this.focus = new THREE.Vector3();
        this.radius = 4;
    }
    update(t, dt, ctx) {
        this.band = [y(380), y(640)];
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        let best = Infinity;
        this.items.forEach((m) => {
            const u = m.userData;
            const a = t * u.speed + u.off;
            const cx = (ctx.side ?? 1) * 7;
            const x = Math.sin(a) * u.r + cx, z = Math.cos(a) * u.r * 0.6 - 18;
            const yy = u.cy + Math.sin(t * 0.3 + u.off) * 1.5;
            const nx = Math.sin(a + 0.05 * Math.sign(u.speed)) * u.r + cx, nz = Math.cos(a + 0.05 * Math.sign(u.speed)) * u.r * 0.6 - 18;
            m.position.set(x, yy, z);
            m.lookAt(nx, yy, nz);
            m.rotateZ(-Math.sign(u.speed) * 0.25);
            const d = Math.abs(yy - ctx.camY);
            if (d < best) { best = d; this.focus.copy(m.position); }
        });
    }
}

/* =========================================================
   Siphonophore: a colonial chain of glowing zooids
   ========================================================= */
function makeSiphonophore(U, length) {
    const n = 420;
    const g = new THREE.BufferGeometry();
    const s = new Float32Array(n);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) s[i] = i / (n - 1);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aS', new THREE.BufferAttribute(s, 1));
    const pts = new THREE.Points(g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { ...U, uLen: { value: length }, uPR: { value: Math.min(devicePixelRatio, 2) } },
        vertexShader: /* glsl */`
            ${WATER}
            uniform float uLen, uPR;
            attribute float aS;
            varying float vA; varying vec3 vC;
            void main(){
              float s = aS;
              vec3 p = vec3(sin(s * 7.0 + uTime * 0.5) * 1.6 * s, -s * uLen, cos(s * 5.0 + uTime * 0.4) * 1.2 * s);
              p.x += sin(s * 22.0 - uTime * 1.2) * 0.25;
              vec4 w = modelMatrix * vec4(p, 1.0);
              float head = smoothstep(0.08, 0.0, s);
              float pulse = pow(0.5 + 0.5 * sin(s * 34.0 - uTime * 3.2), 8.0);
              float cluster = 0.5 + 0.5 * sin(s * 140.0);
              vC = mix(vec3(0.35, 0.7, 1.0), vec3(1.0, 0.55, 0.8), smoothstep(0.1, 0.6, s) * cluster);
              vA = (0.25 + pulse * 1.3 + head * 1.4) * (1.0 - fogAmount(w.xyz) * 0.8);
              vec4 mv = viewMatrix * w;
              gl_PointSize = (4.0 + head * 10.0 + cluster * 3.0) * uPR * (14.0 / -mv.z);
              gl_Position = projectionMatrix * mv;
            }`,
        fragmentShader: /* glsl */`
            varying float vA; varying vec3 vC;
            void main(){
              float d = length(gl_PointCoord - 0.5);
              gl_FragColor = vec4(vC * smoothstep(0.5, 0.0, d) * vA, 1.0);
            }`,
    }));
    pts.frustumCulled = false;
    return pts;
}

class Siphonophores {
    constructor(U) {
        this.species = 'siphon';
        this.object = new THREE.Group();
        [[y(1550), 11, -14, 0.35], [y(2250), -12, -18, -0.4]].forEach(([yy, x, z, rot]) => {
            const s = makeSiphonophore(U, 30);
            s.position.set(x, yy + 12, z);
            s.rotation.set(0.3, 0, rot);
            this.object.add(s);
        });
        this.focus = new THREE.Vector3();
        this.radius = 8;
    }
    update(t, dt, ctx) {
        this.band = [y(1450), y(2350)];
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        let best = Infinity;
        this.object.children.forEach((s) => {
            s.rotation.y = Math.sin(t * 0.07) * 0.5;
            const mid = s.position.y - 6;
            const d = Math.abs(mid - ctx.camY);
            if (d < best) { best = d; this.focus.set(s.position.x, mid, s.position.z); }
        });
    }
}

/* =========================================================
   Anglerfish
   ========================================================= */
// Anglerfish: a gaping mouth you can see into, needle fangs on both jaws,
// and a lure that is the only light it has.
const ANGLER_MOUTH = /* glsl */`
    float mouthLine(float x){ return -0.04 - x * x * 0.16; }
    float mouthOpen(float x, float z, float open){
      return open * smoothstep(0.3, 1.1, z) * max(0.0, 1.0 - pow(x / 0.92, 2.0));
    }`;
function anglerMouth(x, z, open) {
    const line = -0.04 - x * x * 0.16;
    const t = Math.min(1, Math.max(0, (z - 0.3) / 0.8));
    return { line, h: open * t * t * (3 - 2 * t) * Math.max(0, 1 - (x / 0.92) ** 2) };
}

function makeAngler(U) {
    const group = new THREE.Group();
    const lure = new THREE.Vector3();
    const lureU = { value: lure };
    const openU = { value: 0.16 };
    // head-heavy body: big round head, protruding lower jaw, short tapering tail
    const g = new THREE.SphereGeometry(1, 96, 72);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), yy = p.getY(i), z = p.getZ(i);
        if (z < 0) { const k = 1 + z * 0.5; x *= k; yy *= k; z *= 1.8; }
        if (yy < 0.0 && z > 0) { z *= 1.0 + 0.32 * -yy; yy *= 1.12; }   // underbite
        p.setXYZ(i, x * 1.08, yy * 0.9, z * 1.12);
    }
    g.computeVertexNormals();
    const body = new THREE.Mesh(g, new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { ...U, uLure: lureU, uOpen: openU },
        vertexShader: /* glsl */`
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
            void main(){ vLocal = position; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            ${ANGLER_MOUTH}
            uniform vec3 uLure; uniform float uOpen;
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
            void main(){
              float line = mouthLine(vLocal.x);
              float gap = mouthOpen(vLocal.x, vLocal.z, uOpen);
              float dm = abs(vLocal.y - line);
              if (vLocal.z > 0.25 && dm < gap) discard;                 // the open mouth
              vec3 n = normalize(vN);
              vec3 L = uLure - vW;
              float d = length(L);
              vec3 Ld = L / d;
              float lureFall = 4.5 / (1.0 + d * d * 0.45);
              if (!gl_FrontFacing) {
                // inside the mouth: dark, wet, faintly lit by the lure
                vec3 inside = vec3(0.07, 0.01, 0.02) * (0.4 + lureFall * 0.8);
                gl_FragColor = vec4(fogWater(inside, vW), 1.0);
                return;
              }
              // velvety, warty skin
              float warts = smoothstep(0.55, 0.85, snoise(vLocal * 7.0));
              n = normalize(n + vec3(snoise(vLocal * 11.0), snoise(vLocal * 11.0 + 3.0), snoise(vLocal * 11.0 + 7.0)) * 0.22 + n * warts * 0.3);
              float tone = snoise(vLocal * 2.5) * 0.5 + 0.5;
              vec3 albedo = mix(vec3(0.06, 0.045, 0.04), vec3(0.14, 0.1, 0.08), tone) + warts * 0.04;
              // lips: slightly paler rim around the gape
              albedo = mix(albedo, vec3(0.22, 0.12, 0.11), smoothstep(gap + 0.07, gap, dm) * step(0.25, vLocal.z));
              vec3 V = normalize(cameraPosition - vW);
              vec3 lureLight = vec3(0.45, 1.0, 0.85) * max(dot(n, Ld), 0.0) * lureFall;
              float spec = pow(max(dot(reflect(-Ld, n), V), 0.0), 24.0) * lureFall * 0.5;
              float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0) * lureFall * 0.15;
              vec3 c = shadeWater(albedo, n, vW) + albedo * lureLight * 2.6 + vec3(0.5, 1.0, 0.9) * (spec + rim);
              // tiny, glassy eye
              float eye = smoothstep(0.065, 0.04, length(vec2(abs(vLocal.x) - 0.56, vLocal.y - 0.38))) * step(0.35, vLocal.z);
              c = mix(c, vec3(0.02) + vec3(0.6, 1.0, 0.9) * spec * 6.0, eye);
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    }));
    group.add(body);

    // needle fangs on both jaws (positions follow the gape every frame)
    const toothGeo = new THREE.ConeGeometry(0.028, 1, 6);
    toothGeo.rotateX(Math.PI);
    toothGeo.translate(0, -0.5, 0); // base at origin, tip pointing down
    const toothMat = new THREE.ShaderMaterial({
        uniforms: { ...U, uLure: lureU },
        vertexShader: /* glsl */`
            varying vec3 vW; varying vec3 vN;
            void main(){ vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix * instanceMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform vec3 uLure;
            varying vec3 vW; varying vec3 vN;
            void main(){
              vec3 n = normalize(vN);
              vec3 L = uLure - vW; float d = length(L);
              vec3 V = normalize(cameraPosition - vW);
              float lit = max(dot(n, L / d), 0.0) * 4.0 / (1.0 + d * d * 0.4);
              float spec = pow(max(dot(reflect(-L / d, n), V), 0.0), 30.0) * 4.0 / (1.0 + d * d * 0.4);
              vec3 c = vec3(0.86, 0.88, 0.82) * (0.06 + lit) + vec3(0.6, 1.0, 0.9) * spec + lampLight(vW, n) * 0.6;
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    const upperN = 16, lowerN = 14;
    const teeth = new THREE.InstancedMesh(toothGeo, toothMat, upperN + lowerN);
    teeth.frustumCulled = false;
    const toothData = [];
    for (let i = 0; i < upperN + lowerN; i++) {
        const upper = i < upperN;
        const k = upper ? i / (upperN - 1) : (i - upperN) / (lowerN - 1);
        const a = (k - 0.5) * 2.2;
        const centre = 1 - Math.abs(k - 0.5) * 2;
        toothData.push({ upper, a, len: (upper ? 0.22 : 0.3) + centre * (upper ? 0.22 : 0.3) * rand(0.6, 1.1), tilt: rand(-0.2, 0.2) });
    }
    group.add(teeth);

    // fins: tail, small pectoral fans, a few dorsal spines
    const finMat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: { ...U, uLure: lureU },
        vertexShader: /* glsl */`
            uniform float uTime; varying vec3 vW; varying vec3 vLocal;
            void main(){ vec3 p = position; p.x += sin(uTime * 2.0 + p.z * 2.0) * max(0.0, -p.z - 1.6) * 0.3; vLocal = position; vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform vec3 uLure; varying vec3 vW; varying vec3 vLocal;
            void main(){
              float d = length(uLure - vW);
              float rays = 0.65 + 0.35 * smoothstep(0.2, 0.9, abs(sin(atan(vLocal.y, -vLocal.z - 1.5) * 9.0)));
              vec3 c = vec3(0.1, 0.075, 0.065) * rays * (0.25 + 3.0 / (1.0 + d * d * 0.5));
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    const tailG = shapeGeometry([[0, 0], [0.5, 0.35], [0.9, 0.75], [1.25, 0.85], [1.05, 0.25], [1.05, -0.25], [1.25, -0.85], [0.9, -0.75], [0.5, -0.35], [0, 0]]);
    tailG.rotateY(Math.PI / 2);
    tailG.translate(0, 0, -1.65);
    group.add(new THREE.Mesh(tailG, finMat));
    [-1, 1].forEach((sx) => {
        const fg = shapeGeometry([[0, 0], [0.2, 0.15], [0.42, 0.3], [0.5, 0.12], [0.52, -0.05], [0.45, -0.15], [0.3, -0.2], [0.2, -0.15], [0.1, -0.05], [0, 0]]);
        fg.rotateY(sx * 1.2);
        fg.translate(sx * 0.82, -0.25, -0.35);
        group.add(new THREE.Mesh(fg, finMat));
    });
    const spineMat = new THREE.MeshBasicMaterial({ color: 0x120d0b });
    [[-0.35, 0.9, 0.5], [-0.75, 0.75, 0.42], [-1.1, 0.55, 0.32]].forEach(([z, yy, h]) => {
        const sp = new THREE.Mesh(new THREE.ConeGeometry(0.02, h, 5), spineMat);
        sp.position.set(0, yy + h * 0.4, z);
        sp.rotation.x = -0.5;
        group.add(sp);
    });

    // illicium (fishing rod) + esca (lure) with dangling filaments
    const rodPivot = new THREE.Group();
    rodPivot.position.set(0, 0.85, 0.5);
    group.add(rodPivot);
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.7, 0.3), new THREE.Vector3(0, 0.92, 1.0), new THREE.Vector3(0, 0.6, 1.55)]);
    rodPivot.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.017, 6), new THREE.MeshBasicMaterial({ color: 0x1c1613 })));
    const tip = curve.getPoint(1);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.62, 0.92, 0.84) }));
    bulb.position.copy(tip);
    rodPivot.add(bulb);
    const fil = [];
    for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        fil.push(0, 0, 0, Math.cos(a) * 0.08, -0.18 - k * 0.04, Math.sin(a) * 0.08);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fil, 3));
    const filaments = new THREE.LineSegments(fg, new THREE.LineBasicMaterial({ color: new THREE.Color(0.35, 0.85, 0.75) }));
    bulb.add(filaments);
    // soft round glow (a single point sprite, so there is no quad edge to see)
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    const glow = new THREE.Points(gg, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...U, uPR: { value: Math.min(devicePixelRatio, 2) } },
        vertexShader: /* glsl */`uniform float uPR; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = 520.0 * uPR / -mv.z; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: /* glsl */`
            uniform float uTime;
            void main(){ float d = length(gl_PointCoord - 0.5); float flick = 0.85 + 0.15 * sin(uTime * 7.0) * sin(uTime * 3.1);
              float a = (exp(-d * 9.0) * 0.7 + exp(-d * 30.0) * 0.5) * flick * smoothstep(0.5, 0.25, d); gl_FragColor = vec4(vec3(0.4, 1.0, 0.85) * a, 1.0); }`,
    }));
    glow.frustumCulled = false;
    bulb.add(glow);
    group.userData = { lure, bulb, rodPivot, glow, teeth, toothData, openU };
    return group;
}

class Angler {
    constructor(U) {
        this.species = 'angler';
        this.object = makeAngler(U);
        this.object.scale.setScalar(1.6);
        this.base = new THREE.Vector3(6.5, y(3175), -2);
        this.focus = new THREE.Vector3();
        this.radius = 3;
        this.dummy = new THREE.Object3D();
    }
    update(t, dt, ctx) {
        this.band = [y(3100), y(3260)];
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        const o = this.object;
        const u = o.userData;
        o.position.set((ctx.side ?? 1) * this.base.x + Math.sin(t * 0.2) * 1.2, this.base.y + Math.sin(t * 0.5) * 0.35, this.base.z + Math.cos(t * 0.17) * 1.0);
        o.rotation.set(Math.sin(t * 0.4) * 0.05, -0.75 * (ctx.side ?? 1) + Math.sin(t * 0.25) * 0.3, Math.sin(t * 0.3) * 0.04);
        // the jaw slowly gapes and closes
        const open = 0.17 + 0.11 * (0.5 + 0.5 * Math.sin(t * 0.55));
        u.openU.value = open;
        u.toothData.forEach((d, i) => {
            const x = Math.sin(d.a) * 0.98, z = Math.cos(d.a) * 1.18 + 0.05;
            const { line, h } = anglerMouth(x, z, open);
            this.dummy.position.set(x * 1.0, line + (d.upper ? h : -h), z);
            this.dummy.rotation.set(d.upper ? 0.15 : Math.PI - 0.25, 0, d.tilt);
            this.dummy.scale.set(1, d.len, 1);
            this.dummy.updateMatrix();
            u.teeth.setMatrixAt(i, this.dummy.matrix);
        });
        u.teeth.instanceMatrix.needsUpdate = true;
        u.rodPivot.rotation.x = Math.sin(t * 1.3) * 0.12;
        u.rodPivot.rotation.z = Math.sin(t * 0.9) * 0.1;
        o.updateMatrixWorld(true);
        u.bulb.getWorldPosition(u.lure);
        this.focus.copy(o.position);
    }
}

/* =========================================================
   Comb jelly (ctenophore): rainbow cilia rippling down 8 rows
   ========================================================= */
function makeCombJelly(U, size) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 56, 40), new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { ...U, uPhase: { value: Math.random() * 10 } },
        vertexShader: /* glsl */`
            uniform float uTime, uPhase;
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
            void main(){
              vec3 p = position;
              p.xz *= 0.8 + 0.04 * sin(uTime * 1.3 + uPhase + p.y * 3.0);
              p.y *= 1.45;
              vLocal = vec3(position.x, position.y * 1.45, position.z);
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform float uPhase;
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
            vec3 hue(float h){ return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
            void main(){
              vec3 V = normalize(cameraPosition - vW);
              float fres = pow(1.0 - abs(dot(normalize(vN), V)), 2.0);
              float ang = atan(vLocal.z, vLocal.x);
              float row = smoothstep(0.86, 1.0, cos(ang * 8.0));
              float along = smoothstep(1.35, 0.4, abs(vLocal.y));
              float beat = 0.5 + 0.5 * sin(vLocal.y * 26.0 - uTime * 9.0 + uPhase);
              vec3 rainbow = hue(fract(vLocal.y * 0.45 - uTime * 0.35 + ang * 0.05 + uPhase));
              vec3 c = rainbow * row * along * (0.5 + beat * 1.4) * 1.3;
              c += vec3(0.25, 0.45, 0.6) * fres * 0.35;
              c += vec3(0.6, 0.8, 1.0) * lampLight(vW, normalize(vN)) * 0.25;
              gl_FragColor = vec4(c * (1.0 - fogAmount(vW)), 1.0);
            }`,
    }));
    m.scale.setScalar(size);
    return m;
}

class CombJellies {
    constructor(U) {
        this.species = 'comb';
        this.object = new THREE.Group();
        [[y(4250), 8, -6, 1.1], [y(4700), -9, -10, 1.4], [y(5150), 10, -12, 0.9], [y(4450), 13, -20, 0.8]].forEach(([yy, x, z, s]) => {
            const c = makeCombJelly(U, s);
            c.position.set(x, yy, z);
            c.userData.base = c.position.clone();
            this.object.add(c);
        });
        this.focus = new THREE.Vector3();
        this.radius = 2;
    }
    update(t, dt, ctx) {
        this.band = [y(4250), y(5150)];
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        let best = Infinity;
        this.object.children.forEach((c, i) => {
            c.position.y = c.userData.base.y + Math.sin(t * 0.3 + i) * 0.8;
            c.position.x = Math.abs(c.userData.base.x) * (ctx.side ?? 1);
            c.rotation.set(Math.sin(t * 0.2 + i) * 0.3, t * 0.1 + i, Math.cos(t * 0.25 + i) * 0.25);
            const d = Math.abs(c.position.y - ctx.camY);
            if (d < best) { best = d; this.focus.copy(c.position); }
        });
    }
}

/* =========================================================
   Giant squid
   ========================================================= */
function makeSquid(U) {
    const group = new THREE.Group();
    const skin = /* glsl */`
        vec3 squidSkin(vec3 local){
          float spots = smoothstep(0.35, 0.75, snoise(local * 3.2) * 0.5 + 0.5);
          return mix(vec3(0.42, 0.09, 0.07), vec3(0.75, 0.25, 0.16), spots);
        }`;
    // mantle (lathe along +y)
    const mantle = new THREE.Mesh(lathe([[0.58, 0], [0.66, 0.6], [0.64, 1.8], [0.52, 3.2], [0.32, 4.3], [0.12, 4.9], [0, 5.1]], 32, false), new THREE.ShaderMaterial({
        uniforms: { ...U },
        vertexShader: /* glsl */`
            uniform float uTime;
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
            void main(){ vec3 p = position; p.xz *= 1.0 + 0.05 * sin(uTime * 1.1) * smoothstep(3.5, 0.5, p.y); vLocal = position; vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            ${skin}
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
            void main(){
              vec3 n = normalize(vN);
              vec3 V = normalize(cameraPosition - vW);
              vec3 c = shadeWater(squidSkin(vLocal), n, vW);
              c += vec3(0.6, 0.3, 0.4) * pow(1.0 - abs(dot(n, V)), 3.0) * 0.12;
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    }));
    group.add(mantle);
    // fins near the tip
    const finG = shapeGeometry([[0, 0], [0.6, 0.2], [1.2, 0.5], [1.4, 1.2], [1.0, 1.4], [0.4, 1.5], [0, 1.6], [-0.4, 1.5], [-1.0, 1.4], [-1.4, 1.2], [-1.2, 0.5], [-0.6, 0.2], [0, 0]]);
    finG.translate(0, 3.6, 0);
    const finMat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: { ...U },
        vertexShader: /* glsl */`uniform float uTime; varying vec3 vW; varying vec3 vLocal; void main(){ vec3 p = position; p.z += sin(uTime * 1.6 + abs(p.x) * 2.0) * abs(p.x) * 0.25; vLocal = position; vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`${WATER}
            varying vec3 vW; varying vec3 vLocal;
            void main(){ vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(n, cameraPosition - vW) < 0.0) n = -n; vec3 c = shadeWater(vec3(0.6, 0.18, 0.13), n, vW); gl_FragColor = vec4(fogWater(c, vW), 1.0); }`,
    });
    group.add(new THREE.Mesh(finG, finMat));
    // head + eyes
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.62, 32, 24), mantle.material);
    head.scale.set(1, 0.9, 1);
    head.position.y = -0.35;
    group.add(head);
    const eyeMat = new THREE.ShaderMaterial({
        uniforms: { ...U },
        vertexShader: /* glsl */`varying vec3 vW; varying vec3 vN; varying vec3 vLocal; void main(){ vLocal = position; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`${WATER}
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
            void main(){
              vec3 n = normalize(vN); vec3 V = normalize(cameraPosition - vW);
              float pupil = smoothstep(0.42, 0.36, length(vLocal.yz));
              vec3 iris = mix(vec3(0.75, 0.62, 0.3), vec3(0.02), pupil);
              float spec = pow(max(dot(reflect(-uLampDir, n), V), 0.0), 40.0) * uLamp * 3.0 + pow(max(dot(n, V), 0.0), 80.0) * 0.6;
              vec3 c = shadeWater(iris, n, vW) + spec;
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    [-1, 1].forEach((s) => {
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), eyeMat);
        e.position.set(s * 0.52, -0.3, 0.08);
        e.rotation.y = s * Math.PI / 2;
        group.add(e);
    });
    // 8 arms + 2 feeding tentacles, bent in the vertex shader
    const parts = [];
    for (let a = 0; a < 10; a++) {
        const c = new THREE.CylinderGeometry(1, 1, 1, 8, 48, true);
        const n = c.attributes.position.count;
        const aT = new Float32Array(n), arm = new Float32Array(n);
        for (let i = 0; i < n; i++) { aT[i] = 0.5 - c.attributes.position.getY(i); arm[i] = a; }
        c.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
        c.setAttribute('aArm', new THREE.BufferAttribute(arm, 1));
        parts.push(c);
    }
    const armsGeo = mergeGeometries(parts);
    const arms = new THREE.Mesh(armsGeo, new THREE.ShaderMaterial({
        uniforms: { ...U },
        vertexShader: /* glsl */`
            uniform float uTime;
            attribute float aT; attribute float aArm;
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal; varying float vT;
            void main(){
              float tent = step(7.5, aArm);
              float ang = tent > 0.5 ? (aArm - 8.0) * 3.14159 + 0.4 : aArm * 0.7854;
              vec3 base = vec3(cos(ang) * 0.32, -0.75, sin(ang) * 0.32);
              vec3 dir = normalize(vec3(cos(ang) * (tent > 0.5 ? 0.12 : 0.3), -1.0, sin(ang) * (tent > 0.5 ? 0.12 : 0.3)));
              vec3 side = normalize(cross(dir, vec3(0.0, 0.0, 1.0) + vec3(0.001)));
              vec3 bi = normalize(cross(dir, side));
              float len = tent > 0.5 ? 8.2 : 4.6;
              float t = aT;
              vec3 c = base + dir * len * t;
              float sp = tent > 0.5 ? 0.6 : 1.0;
              c += side * sin(t * 4.0 - uTime * 1.2 * sp + aArm * 1.7) * 0.75 * t * t;
              c += bi * cos(t * 3.0 - uTime * 0.9 * sp + aArm) * 0.6 * t * t;
              float r = tent > 0.5 ? mix(0.075, 0.03, t) + smoothstep(0.74, 0.86, t) * smoothstep(1.0, 0.9, t) * 0.16 : mix(0.2, 0.015, pow(t, 0.8));
              vec3 radial = side * position.x + bi * position.z;
              vec3 p = c + radial * r;
              vT = t; vLocal = p;
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix) * radial);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            ${skin}
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal; varying float vT;
            void main(){
              vec3 n = normalize(vN);
              vec3 albedo = squidSkin(vLocal * 1.5);
              float suckers = smoothstep(0.6, 0.9, sin(vT * 160.0)) * 0.25;
              vec3 c = shadeWater(albedo + suckers, n, vW);
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    }));
    arms.frustumCulled = false;
    group.add(arms);
    return group;
}

class Squid {
    constructor(U) {
        this.species = 'squid';
        this.object = makeSquid(U);
        this.object.scale.setScalar(1.25);
        this.focus = new THREE.Vector3();
        this.radius = 6;
    }
    update(t, dt, ctx) {
        this.band = [y(5500), y(5950)];
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        const o = this.object;
        o.position.set((ctx.side ?? 1) * 8.5 + Math.sin(t * 0.12) * 2.5, clamp(ctx.camY, y(5950), y(5500)) + 2.5 + Math.sin(t * 0.33) * 0.7, -9 + Math.cos(t * 0.1) * 2);
        o.rotation.set(0.25 + Math.sin(t * 0.2) * 0.08, t * 0.05, -0.55 * (ctx.side ?? 1) + Math.sin(t * 0.27) * 0.1);
        this.focus.copy(o.position).add(new THREE.Vector3(0, -1.5, 0));
    }
}

/* =========================================================
   Tube worms (around the vents)
   ========================================================= */
function makeTubeWorms(U, vents, count) {
    const group = new THREE.Group();
    const stalk = new THREE.CylinderGeometry(0.045, 0.07, 1, 6, 6, true);
    stalk.translate(0, 0.5, 0);
    const plume = new THREE.SphereGeometry(0.11, 10, 8);
    plume.scale(1, 2.2, 1);
    plume.translate(0, 1.12, 0);
    const offs = new Float32Array(count);
    const dummy = new THREE.Object3D();
    const stalks = new THREE.InstancedMesh(stalk, null, count);
    const plumes = new THREE.InstancedMesh(plume, null, count);
    for (let i = 0; i < count; i++) {
        const v = vents[i % vents.length];
        const a = Math.random() * 6.28, r = 2.2 + Math.random() * 4.5;
        const x = v.x + Math.cos(a) * r, z = v.z + Math.sin(a) * r;
        dummy.position.set(x, floorHeight(x, z) + Math.max(0, 3.2 - r * 0.35) - 0.1, z);
        dummy.rotation.set(rand(-0.25, 0.25), rand(0, 6), rand(-0.25, 0.25));
        const h = rand(0.8, 2.4);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        stalks.setMatrixAt(i, dummy.matrix);
        plumes.setMatrixAt(i, dummy.matrix);
        offs[i] = Math.random() * 6.28;
    }
    const mk = (color, emissive) => new THREE.ShaderMaterial({
        uniforms: { ...U, uColor: { value: new THREE.Color(color) }, uEm: { value: emissive } },
        vertexShader: /* glsl */`
            uniform float uTime; attribute float aOff;
            varying vec3 vW; varying vec3 vN;
            void main(){
              vec3 p = position;
              p.x += sin(uTime * 0.9 + aOff) * p.y * p.y * 0.06;
              p.z += cos(uTime * 0.7 + aOff) * p.y * p.y * 0.05;
              vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform vec3 uColor; uniform float uEm;
            varying vec3 vW; varying vec3 vN;
            void main(){
              vec3 c = shadeWater(uColor, normalize(vN), vW) + uColor * uEm * (0.8 + 0.2 * sin(uTime * 2.0 + vW.x));
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    [stalks, plumes].forEach((m) => m.geometry.setAttribute('aOff', new THREE.InstancedBufferAttribute(offs, 1)));
    stalks.material = mk('#e8e2d4', 0.03);
    plumes.material = mk('#ff2a3a', 0.55);
    group.add(stalks, plumes);
    return group;
}

class TubeWorms {
    constructor(U, vents, count) {
        this.species = 'tubeworm';
        this.object = makeTubeWorms(U, vents, count);
        this.focus = vents[0].clone().add(new THREE.Vector3(0, 2, 2));
        this.radius = 5;
    }
    update(t, dt, ctx) { this.object.visible = ctx.camY < y(9500); }
}

/* =========================================================
   Legendary: the abyssal leviathan
   ========================================================= */
const LEV_RINGS = 180;
const LEV_RADIAL = 32;
const LEV_LAG = 0.058;     // seconds of path between rings
const LEV_HEAD_SCALE = 2.6;

function smoothstepJS(a, b, v) { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); }
// body thickness along its length (s: 0 neck .. 1 tail tip)
function levRadius(s) {
    const neck = 0.82 + 0.5 * smoothstepJS(0.0, 0.12, s);
    const shoulders = 1.0 + 0.18 * Math.exp(-Math.pow((s - 0.2) / 0.12, 2));
    const taper = 1 - smoothstepJS(0.35, 1.0, s) * 0.95;
    return 1.55 * neck * shoulders * taper;
}
// dragon cross-section: flatter belly, a keel along the spine, ridges down the flanks
function levSection(a, r) {
    const sa = Math.sin(a), ca = Math.cos(a);
    let rr = r * (sa >= 0 ? 1.0 : 0.8);
    const dTop = a - Math.PI / 2;
    rr += r * 0.2 * Math.exp(-(dTop * dTop) / 0.06);
    const dSide = Math.min(Math.abs(a), Math.abs(a - Math.PI), Math.abs(a - Math.PI * 2));
    rr += r * 0.07 * Math.exp(-(dSide * dSide) / 0.015);
    return [ca * rr * 1.06, sa * rr];
}

/* ---------- the head: a raymarched signed-distance sculpture ---------- */
const LEV_HEAD_SDF = /* glsl */`
uniform float uJaw;
float sdEllipsoid(vec3 p, vec3 r){ float k0 = length(p / r); float k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / k1; }
float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2){
  vec3 ba = b - a; float l2 = dot(ba, ba); float rr = r1 - r2; float a2 = l2 - rr * rr; float il2 = 1.0 / l2;
  vec3 pa = p - a; float y = dot(pa, ba); float z = y - l2; vec3 xv = pa * l2 - ba * y; float x2 = dot(xv, xv);
  float y2 = y * y * l2; float z2 = z * z * l2; float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float smax(float a, float b, float k){ return -smin(-a, -b, k); }
vec3 rotX(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
const vec3 EYE = vec3(0.6, 0.44, 1.5);
// returns (distance, material): 1 skin, 2 teeth, 3 throat, 4 horn
vec2 mapHead(vec3 p){
  float bound = length((p - vec3(0.0, 0.1, 0.4)) * vec3(1.0, 1.1, 0.62)) - 2.75;
  if (bound > 0.4) return vec2(bound * 0.6, 1.0);
  vec3 q = vec3(abs(p.x), p.y, p.z);
  // --- upper skull ---
  float d = sdEllipsoid(p - vec3(0.0, 0.3, 0.5), vec3(0.98, 0.74, 1.2));
  d = smin(d, sdRoundCone(p, vec3(0.0, 0.24, 0.9), vec3(0.0, 0.07, 4.0), 0.74, 0.21), 0.6);
  d = smin(d, sdRoundCone(p, vec3(0.0, 0.05, -1.9), vec3(0.0, 0.2, 0.3), 0.92, 0.82), 0.5);        // neck
  d = smin(d, sdEllipsoid(q - vec3(0.52, 0.66, 1.32), vec3(0.32, 0.18, 0.62)), 0.18);             // brows
  d = smin(d, sdEllipsoid(q - vec3(0.62, 0.05, 0.75), vec3(0.42, 0.42, 0.55)), 0.3);              // cheeks
  d = smax(d, (-0.02 + 0.025 * p.z) - p.y, 0.07);                                                 // flat palate
  d = smax(d, -(length(q - EYE) - 0.19), 0.06);                                                   // eye sockets
  d = smax(d, -(length(q - vec3(0.16, 0.29, 3.62)) - 0.065), 0.04);                               // nostrils
  float mat = 1.0;
  // --- horns, crest and cheek spikes ---
  float horn = sdRoundCone(q, vec3(0.42, 0.7, 0.45), vec3(0.78, 1.28, -0.35), 0.21, 0.15);
  horn = min(horn, sdRoundCone(q, vec3(0.78, 1.28, -0.35), vec3(0.98, 1.56, -1.35), 0.15, 0.1));
  horn = min(horn, sdRoundCone(q, vec3(0.98, 1.56, -1.35), vec3(0.96, 1.58, -2.35), 0.1, 0.055));
  horn = min(horn, sdRoundCone(q, vec3(0.96, 1.58, -2.35), vec3(0.82, 1.42, -3.15), 0.055, 0.01));
  horn = min(horn, sdRoundCone(q, vec3(0.8, 0.36, 0.15), vec3(1.32, 0.5, -0.55), 0.15, 0.08));
  horn = min(horn, sdRoundCone(q, vec3(1.32, 0.5, -0.55), vec3(1.62, 0.42, -1.4), 0.08, 0.012));
  horn = min(horn, sdRoundCone(q, vec3(0.82, -0.08, 0.55), vec3(1.35, -0.22, -0.25), 0.1, 0.01));
  horn = min(horn, sdRoundCone(q, vec3(0.76, -0.12, 1.05), vec3(1.2, -0.3, 0.45), 0.08, 0.01));
  for (int i = 0; i < 4; i++){
    float z = 2.5 - float(i) * 0.62;
    horn = min(horn, sdRoundCone(p, vec3(0.0, 0.62 + float(i) * 0.06, z), vec3(0.0, 0.98 + float(i) * 0.12, z - 0.42), 0.09, 0.008));
  }
  if (horn < d + 0.03) mat = 4.0;
  d = smin(d, horn, 0.1);
  // --- upper fangs (repeated along the jaw line) ---
  float zc = clamp(floor((q.z - 1.0) / 0.3 + 0.5), 0.0, 9.0) * 0.3 + 1.0;
  float w = mix(0.7, 0.2, (zc - 1.0) / 2.7);
  float lenT = (mod(zc * 3.33, 2.0) < 1.0 ? 0.42 : 0.3) * (zc > 3.2 ? 1.2 : 1.0);
  float teeth = sdRoundCone(q, vec3(w, 0.02, zc), vec3(w - 0.03, -lenT, zc + 0.05), 0.065, 0.006);
  // --- lower jaw on its hinge ---
  vec3 hinge = vec3(0.0, -0.08, 0.35);
  vec3 pj = rotX(p - hinge, -uJaw) + hinge;
  vec3 qj = vec3(abs(pj.x), pj.y, pj.z);
  float jaw = sdEllipsoid(pj - vec3(0.0, -0.32, 0.9), vec3(0.7, 0.34, 0.95));
  jaw = smin(jaw, sdEllipsoid(pj - vec3(0.0, -0.27, 2.2), vec3(0.46, 0.22, 1.25)), 0.3);
  jaw = smin(jaw, sdEllipsoid(pj - vec3(0.0, -0.22, 3.25), vec3(0.22, 0.14, 0.48)), 0.2);
  jaw = smax(jaw, pj.y + 0.05, 0.05);
  jaw = smin(jaw, sdRoundCone(qj, vec3(0.5, -0.4, 1.0), vec3(0.85, -0.7, 0.4), 0.08, 0.01), 0.06);  // jaw barbs
  float zl = clamp(floor((qj.z - 1.0) / 0.3 + 0.5), 0.0, 8.0) * 0.3 + 1.0;
  float wl = mix(0.58, 0.17, (zl - 1.0) / 2.4);
  teeth = min(teeth, sdRoundCone(qj, vec3(wl, -0.06, zl), vec3(wl - 0.03, 0.3, zl + 0.04), 0.06, 0.006));
  // throat (only seen when the jaw opens)
  float throat = sdEllipsoid(p - vec3(0.0, -0.16, 1.35), vec3(0.55, 0.2, 1.5));
  vec2 res = vec2(d, mat);
  if (jaw < res.x) res = vec2(jaw, 1.0);
  if (teeth < res.x) res = vec2(teeth, 2.0);
  if (throat < res.x) res = vec2(throat, 3.0);
  return res;
}`;

const LEV_SCALES = /* glsl */`
// hex-ish armoured scales: returns a normal tilt (in tangent space) and an edge mask
vec3 scaleTilt(vec2 g){
  vec2 r = vec2(1.0, 1.732);
  vec2 h = r * 0.5;
  vec2 a = mod(g, r) - h;
  vec2 b = mod(g - h, r) - h;
  vec2 f = dot(a, a) < dot(b, b) ? a : b;
  float edge = smoothstep(0.32, 0.5, length(f));
  return vec3(f * 1.4, edge);
}`;

function makeLeviathan(U) {
    const group = new THREE.Group();
    const roarU = { value: 0 };
    const jawU = { value: 0.15 };

    /* ----- body: armoured dragon cross-section, re-skinned every frame ----- */
    const vCount = LEV_RINGS * (LEV_RADIAL + 1);
    const pos = new Float32Array(vCount * 3);
    const tan = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2);
    const top = new Float32Array(vCount);
    const idx = [];
    for (let i = 0; i < LEV_RINGS; i++) {
        for (let j = 0; j <= LEV_RADIAL; j++) {
            const k = i * (LEV_RADIAL + 1) + j;
            uv[k * 2] = j / LEV_RADIAL;
            uv[k * 2 + 1] = i / (LEV_RINGS - 1);
            top[k] = Math.sin((j / LEV_RADIAL) * Math.PI * 2);
        }
    }
    for (let i = 0; i < LEV_RINGS - 1; i++) {
        for (let j = 0; j < LEV_RADIAL; j++) {
            const a = i * (LEV_RADIAL + 1) + j, b = a + LEV_RADIAL + 1;
            idx.push(a, a + 1, b, b, a + 1, b + 1);
        }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    bg.setAttribute('aTan', new THREE.BufferAttribute(tan, 3).setUsage(THREE.DynamicDrawUsage));
    bg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vCount * 3), 3).setUsage(THREE.DynamicDrawUsage));
    bg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    bg.setAttribute('aTop', new THREE.BufferAttribute(top, 1));
    bg.setIndex(idx);
    const bodyLen = LEV_RINGS * LEV_LAG * 6.6;
    const body = new THREE.Mesh(bg, new THREE.ShaderMaterial({
        uniforms: { ...U, uRoar: roarU, uBeastSelf: { value: 1 }, uLen: { value: bodyLen } },
        vertexShader: /* glsl */`
            attribute float aTop; attribute vec3 aTan;
            varying vec3 vW; varying vec3 vN; varying vec3 vT; varying vec2 vUv; varying float vTop;
            void main(){ vUv = uv; vTop = aTop; vW = position; vN = normal; vT = aTan; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            ${LEV_SCALES}
            uniform float uRoar, uLen;
            varying vec3 vW; varying vec3 vN; varying vec3 vT; varying vec2 vUv; varying float vTop;
            void main(){
              vec3 n = normalize(vN);
              vec3 T = normalize(vT - n * dot(vT, n));
              vec3 B = cross(n, T);
              float s = vUv.y;
              float girth = 6.0 * (1.0 - smoothstep(0.35, 1.0, s) * 0.9);
              vec2 g = vec2(s * uLen * 2.2, vUv.x * girth * 3.2);
              vec3 sc = scaleTilt(g);
              float belly = smoothstep(-0.35, -0.75, vTop);
              // belly: broad transverse plates instead of scales
              float plate = fract(s * uLen * 1.1);
              float plateEdge = smoothstep(0.86, 0.98, plate);
              vec3 tilt = mix(vec3(sc.xy, 0.0), vec3(0.0, (plate - 0.5) * 0.9, 0.0), belly);
              n = normalize(n + (T * tilt.y + B * tilt.x) * 0.55);
              vec3 V = normalize(cameraPosition - vW);
              float ndv = max(dot(n, V), 0.0);
              // oil-slick iridescence on the dark back
              vec3 irid = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + ndv * 1.4 + s * 3.0));
              vec3 back = mix(vec3(0.03, 0.045, 0.065), vec3(0.06, 0.08, 0.11), snoise(vec3(g * 0.08, 1.0)) * 0.5 + 0.5);
              back *= 1.0 - sc.z * 0.45;
              vec3 bellyC = mix(vec3(0.3, 0.29, 0.27), vec3(0.18, 0.17, 0.16), plateEdge);
              vec3 albedo = mix(back, bellyC, belly);
              vec3 c = shadeWater(albedo, n, vW);
              vec3 R = reflect(-uLampDir, n);
              float spec = pow(max(dot(R, V), 0.0), 26.0);
              c += lampLight(vW, n) * spec * mix(2.2, 0.8, belly) * (0.6 + irid * 0.6);
              if (uBeast.w > 0.0) {
                vec3 Lb = normalize(uBeast.xyz - vW);
                c += vec3(0.45, 0.9, 1.0) * pow(max(dot(reflect(-Lb, n), V), 0.0), 20.0) * uBeast.w * 0.25 * (1.0 - belly);
              }
              c += irid * pow(1.0 - ndv, 4.0) * 0.12 * (1.0 - belly);
              c += vec3(1.0, 0.45, 0.18) * max(-n.y, 0.0) * albedo * 1.4;                   // vent glow from below
              // bioluminescence: a lateral line of round photophores, pulsing toward the tail
              float along = s * uLen;
              float lat = smoothstep(0.1, 0.0, abs(vTop + 0.08) - 0.0);
              vec2 cell = vec2(fract(along * 0.9) - 0.5, (vTop + 0.08) * 3.2);
              float spot = smoothstep(0.17, 0.08, length(cell)) * lat;
              float pulse = pow(0.5 + 0.5 * sin(along * 0.5 - uTime * 3.2), 3.0);
              float ventral = smoothstep(0.05, 0.0, abs(vTop + 0.97)) * smoothstep(0.3, 0.1, abs(fract(along * 0.45) - 0.5));
              vec3 glow = vec3(0.3, 0.8, 1.0) * spot * (0.4 + pulse * 2.4) + vec3(0.45, 0.95, 0.85) * ventral * (0.3 + pulse);
              glow *= smoothstep(0.0, 0.05, s) * smoothstep(0.98, 0.8, s) * (1.0 + uRoar * 1.5);
              gl_FragColor = vec4(fogWater(c, vW) + glow * (1.0 - fogAmount(vW) * 0.4), 1.0);
            }`,
    }));
    body.frustumCulled = false;
    group.add(body);

    /* ----- head: a box that raymarches the sculpted skull inside it ----- */
    const head = new THREE.Group();
    head.scale.setScalar(LEV_HEAD_SCALE);
    group.add(head);
    const invModel = new THREE.Matrix4();
    const boxGeo = new THREE.BoxGeometry(5.8, 5.6, 8.4);
    boxGeo.translate(0, -0.3, 0.45);
    const headMat = new THREE.ShaderMaterial({
        uniforms: { ...U, uInv: { value: invModel }, uModel: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uJaw: jawU, uRoar: roarU, uBeastSelf: { value: 1 } },
        vertexShader: /* glsl */`
            varying vec3 vLocal;
            void main(){ vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            ${LEV_HEAD_SDF}
            ${LEV_SCALES}
            uniform mat4 uInv, uModel, uProj; uniform float uRoar;
            varying vec3 vLocal;
            // loops start at a runtime zero so the D3D compiler can't unroll them (unrolling made the
            // shader take ~8 s to compile on Windows)
            vec3 headNormal(vec3 p, int ZERO){
              vec3 n = vec3(0.0);
              for (int i = ZERO; i < 4; i++){
                vec3 e = 0.5773 * (2.0 * vec3(float(((i + 3) >> 1) & 1), float((i >> 1) & 1), float(i & 1)) - 1.0);
                n += e * mapHead(p + 0.004 * e).x;
              }
              return normalize(n);
            }
            void main(){
              int ZERO = int(min(uTime, 0.0));
              vec3 ro = (uInv * vec4(cameraPosition, 1.0)).xyz;
              vec3 rd = normalize(vLocal - ro);
              float t = 0.0;
              vec2 h = vec2(1.0, 0.0);
              bool hit = false;
              vec3 p = vLocal;
              for (int i = ZERO; i < ${LEVIATHAN_STEPS}; i++){
                p = vLocal + rd * t;
                h = mapHead(p);
                if (h.x < 0.0025) { hit = true; break; }
                t += h.x * 0.9;
                if (t > 12.0 || any(greaterThan(abs(p - vec3(0.0, -0.3, 0.45)), vec3(2.95, 2.85, 4.25)))) break;
              }
              if (!hit) discard;
              vec3 nl = headNormal(p, ZERO);
              vec3 wp = (uModel * vec4(p, 1.0)).xyz;
              vec3 n = normalize(mat3(uModel) * nl);
              vec3 V = normalize(cameraPosition - wp);
              // ambient occlusion from a few probes along the normal
              float ao = 0.0;
              for (int k = ZERO + 1; k <= 2; k++){ float hk = 0.1 * float(k); ao += (hk - mapHead(p + nl * hk).x) / float(k); }
              ao = clamp(1.0 - ao * 2.6, 0.25, 1.0);
              vec3 albedo;
              float gloss = 1.0;
              vec3 emis = vec3(0.0);
              if (h.y < 1.5) {
                vec2 g = vec2(p.z * 7.0, atan(p.y, p.x) * 4.5);
                vec3 sc = scaleTilt(g);
                n = normalize(n + (normalize(mat3(uModel) * vec3(0.0, 0.0, 1.0)) * sc.y + normalize(mat3(uModel) * vec3(0.0, 1.0, 0.0)) * sc.x) * 0.3);
                albedo = mix(vec3(0.035, 0.05, 0.07), vec3(0.075, 0.095, 0.12), snoise(p * 3.0) * 0.5 + 0.5) * (1.0 - sc.z * 0.4);
                albedo = mix(albedo, vec3(0.26, 0.24, 0.22), smoothstep(-0.2, -0.45, p.y) * 0.7);        // pale underside
                // photophores tracing the jaw line and the brow
                float line = smoothstep(0.05, 0.0, abs(p.y - (0.02 + 0.025 * p.z) - 0.1)) * step(1.0, p.z) * step(abs(p.x), 0.9);
                float dots = smoothstep(0.35, 0.1, abs(fract(p.z * 3.0) - 0.5));
                emis += vec3(0.3, 0.8, 1.0) * line * dots * (0.8 + uRoar * 1.8);
              } else if (h.y < 2.5) {
                albedo = vec3(0.82, 0.8, 0.72); gloss = 1.6;                                       // fangs
              } else if (h.y < 3.5) {
                albedo = vec3(0.12, 0.01, 0.03);                                                   // throat
                emis += vec3(0.35, 0.85, 1.0) * smoothstep(1.8, 0.2, p.z) * (0.15 + uRoar * 2.6);
              } else {
                float tip = smoothstep(0.5, -2.8, p.z);
                albedo = mix(vec3(0.12, 0.13, 0.15), vec3(0.55, 0.58, 0.6), tip);                   // horns pale toward the tips
                emis += vec3(0.3, 0.75, 1.0) * smoothstep(-2.4, -3.1, p.z) * 0.8;
              }
              vec3 c = shadeWater(albedo, n, wp) * ao;
              vec3 R = reflect(-uLampDir, n);
              c += lampLight(wp, n) * pow(max(dot(R, V), 0.0), 22.0) * 1.6 * gloss;
              if (uBeast.w > 0.0) {
                vec3 Lb = normalize(uBeast.xyz - wp);
                c += vec3(0.45, 0.9, 1.0) * pow(max(dot(reflect(-Lb, n), V), 0.0), 18.0) * uBeast.w * 0.05 * gloss;
              }
              c += vec3(0.25, 0.5, 0.85) * pow(1.0 - max(dot(n, V), 0.0), 4.0) * 0.3;
              c += vec3(1.0, 0.45, 0.18) * max(-n.y, 0.0) * albedo * 1.4;
              // eyes: molten amber with a slit pupil, glowing from inside the sockets
              vec3 qe = vec3(abs(p.x), p.y, p.z) - EYE;
              float eyeD = length(qe);
              if (eyeD < 0.21) {
                float slit = smoothstep(0.035, 0.015, abs(qe.z + qe.y * 0.2));
                vec3 iris = mix(vec3(1.0, 0.7, 0.15), vec3(1.0, 0.35, 0.05), eyeD / 0.21);
                emis += mix(iris * (1.6 + uRoar * 1.5), vec3(0.02), slit);
              }
              vec4 clip = uProj * viewMatrix * vec4(wp, 1.0);
              gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
              gl_FragColor = vec4(fogWater(c, wp) + emis * (1.0 - fogAmount(wp) * 0.4), 1.0);
            }`,
    });
    const headBox = new THREE.Mesh(boxGeo, headMat);
    headBox.frustumCulled = false;
    head.add(headBox);
    // soft glows: eyes and the throat (round point sprites)
    const glowPts = new THREE.BufferGeometry();
    glowPts.setAttribute('position', new THREE.Float32BufferAttribute([-0.6, 0.44, 1.5, 0.6, 0.44, 1.5, 0, -0.1, 1.2], 3));
    glowPts.setAttribute('aKind', new THREE.Float32BufferAttribute([0, 0, 1], 1));
    const glows = new THREE.Points(glowPts, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { ...U, uRoar: roarU, uBeastSelf: { value: 1 }, uPR: { value: Math.min(devicePixelRatio, 2) } },
        vertexShader: /* glsl */`
            uniform float uPR, uRoar; attribute float aKind; varying float vKind;
            void main(){ vKind = aKind; vec4 mv = modelViewMatrix * vec4(position, 1.0);
              gl_PointSize = (aKind > 0.5 ? (60.0 + uRoar * 900.0) : (240.0 + uRoar * 160.0)) * uPR / -mv.z; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: /* glsl */`
            uniform float uRoar; varying float vKind;
            void main(){ float d = length(gl_PointCoord - 0.5);
              float a = exp(-d * 8.0) * smoothstep(0.5, 0.2, d);
              vec3 c = vKind > 0.5 ? vec3(0.35, 0.85, 1.0) * a * uRoar * 1.2 : vec3(1.0, 0.55, 0.12) * a * (0.55 + uRoar * 0.6);
              gl_FragColor = vec4(c, 1.0); }`,
    }));
    glows.frustumCulled = false;
    head.add(glows);

    /* ----- shared material for fins, spines, sail ----- */
    const finMat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: { ...U, uRoar: roarU, uBeastSelf: { value: 1 } },
        vertexShader: /* glsl */`
            varying vec3 vW; varying vec3 vN; varying vec2 vP;
            void main(){ vP = position.xz; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform float uRoar;
            varying vec3 vW; varying vec3 vN; varying vec2 vP;
            void main(){
              vec3 n = normalize(vN);
              if (!gl_FrontFacing) n = -n;
              vec2 q = vec2(abs(vP.x), -vP.y);
              float ang = atan(q.y, q.x);
              float rad = length(q);
              float ray = smoothstep(0.08, 0.0, abs(fract(ang / 0.3 + 0.5) - 0.5) * rad) * smoothstep(0.4, 1.4, rad);
              vec3 albedo = mix(vec3(0.03, 0.05, 0.08), vec3(0.16, 0.18, 0.22), ray);
              vec3 V = normalize(cameraPosition - vW);
              vec3 c = shadeWater(albedo, n, vW);
              c += lampLight(vW, n) * pow(max(dot(reflect(-uLampDir, n), V), 0.0), 18.0) * ray;
              c += vec3(1.0, 0.45, 0.18) * max(-n.y, 0.0) * albedo * 1.4;
              // the membrane is thin: light from behind bleeds through it
              float back = pow(max(dot(-V, n), 0.0), 2.0);
              vec3 glow = vec3(0.25, 0.65, 1.0) * (ray * (0.3 + uRoar * 0.9) + back * 0.08 + smoothstep(6.0, 9.0, rad) * 0.15);
              gl_FragColor = vec4(fogWater(c, vW) + glow * (1.0 - fogAmount(vW) * 0.45), 1.0);
            }`,
    });
    const boneMat = new THREE.ShaderMaterial({
        uniforms: { ...U, uRoar: roarU, uBeastSelf: { value: 1 } },
        vertexShader: /* glsl */`
            varying vec3 vW; varying vec3 vN; varying float vH;
            void main(){ vH = position.y; mat4 m = modelMatrix * instanceMatrix; vec4 w = m * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(m) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform float uRoar;
            varying vec3 vW; varying vec3 vN; varying float vH;
            void main(){
              vec3 n = normalize(vN); vec3 V = normalize(cameraPosition - vW);
              vec3 albedo = mix(vec3(0.06, 0.07, 0.09), vec3(0.5, 0.52, 0.55), smoothstep(0.2, 1.0, vH));
              vec3 c = shadeWater(albedo, n, vW) + lampLight(vW, n) * pow(max(dot(reflect(-uLampDir, n), V), 0.0), 24.0) * 1.5;
              vec3 glow = vec3(0.3, 0.8, 1.0) * smoothstep(0.75, 1.0, vH) * (0.8 + uRoar);
              gl_FragColor = vec4(fogWater(c, vW) + glow * (1.0 - fogAmount(vW) * 0.4), 1.0);
            }`,
    });

    /* ----- dorsal blades + membrane sail ----- */
    const SPINES = 52;
    const bladeGeo = new THREE.ConeGeometry(0.2, 1, 4, 1);
    bladeGeo.scale(0.35, 1, 1.4);      // flattened, blade-like
    bladeGeo.translate(0, 0.5, 0);
    const spines = new THREE.InstancedMesh(bladeGeo, boneMat, SPINES);
    spines.frustumCulled = false;
    group.add(spines);
    const sailPos = new Float32Array(SPINES * 2 * 3);
    const sailUv = new Float32Array(SPINES * 2 * 2);
    const sailIdx = [];
    for (let n = 0; n < SPINES; n++) {
        sailUv.set([n / (SPINES - 1), 0, n / (SPINES - 1), 1], n * 4);
        if (n < SPINES - 1) { const a = n * 2; sailIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const sailGeo = new THREE.BufferGeometry();
    sailGeo.setAttribute('position', new THREE.BufferAttribute(sailPos, 3).setUsage(THREE.DynamicDrawUsage));
    sailGeo.setAttribute('uv', new THREE.BufferAttribute(sailUv, 2));
    sailGeo.setIndex(sailIdx);
    const sail = new THREE.Mesh(sailGeo, new THREE.ShaderMaterial({
        side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { ...U, uN: { value: SPINES - 1 }, uRoar: roarU, uBeastSelf: { value: 1 } },
        vertexShader: /* glsl */`varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform float uN, uRoar;
            varying vec2 vUv; varying vec3 vW;
            void main(){
              float f = fract(vUv.x * uN);
              float scallop = 1.0 - 0.42 * sin(3.14159 * f);
              if (vUv.y > scallop) discard;
              float vein = smoothstep(0.1, 0.0, min(f, 1.0 - f));
              float edge = smoothstep(scallop - 0.07, scallop, vUv.y);
              float pulse = 0.6 + 0.4 * sin(vUv.x * 34.0 - uTime * 3.2);
              vec3 c = vec3(0.02, 0.04, 0.06) + vec3(0.3, 0.75, 1.0) * (vein * 0.3 + edge * 0.55) * pulse * (1.0 + uRoar);
              float a = 0.5 + edge * 0.45;
              float fade = 1.0 - fogAmount(vW) * 0.5;
              gl_FragColor = vec4(c * fade, a * fade);
            }`,
    }));
    sail.frustumCulled = false;
    group.add(sail);

    /* ----- fins: real bony rays with membrane stretched between them ----- */
    // Each fin is a fan of curved, tapered bones; the membrane spans neighbouring bones with a
    // scalloped trailing edge. Everything is placed in the vertex shader so the rays can spread,
    // fold and the membrane can billow as the fin strokes.
    const FIN_RAYS = 5;
    const finFanShader = {
        vertexShader: /* glsl */`
            uniform float uAng[5]; uniform float uLen[5]; uniform float uRad[5];
            uniform float uSpread, uBillow, uCurl, uArch, uScallop;
            attribute float aKind; attribute float aRay; attribute float aS; attribute float aF;
            varying vec3 vW; varying vec3 vN; varying float vS; varying float vF; varying float vKind; varying float vEdge;
            vec3 rayPoint(int i, float s){
              float a = uAng[i] * uSpread + uCurl * s * s;
              vec3 p = vec3(cos(a), 0.0, sin(a)) * uLen[i] * s;
              p.y += sin(3.14159 * s) * uArch * (1.0 - float(i) * 0.18);
              return p;
            }
            vec3 membrane(float s, float f){
              int i = int(aRay);
              float sc = s * (1.0 - uScallop * sin(3.14159 * f));        // scalloped edge between bones
              vec3 p = mix(rayPoint(i, sc), rayPoint(i + 1, sc), f);
              p.y += sin(3.14159 * f) * sin(3.14159 * sc) * uBillow * 0.55; // cupped by the water
              return p;
            }
            void main(){
              vec3 p, n;
              vS = aS; vF = aF; vKind = aKind;
              if (aKind < 0.5) {
                p = membrane(aS, aF);
                vec3 ds = membrane(min(aS + 0.02, 1.0), aF) - membrane(max(aS - 0.02, 0.0), aF);
                vec3 df = membrane(aS, min(aF + 0.02, 1.0)) - membrane(aS, max(aF - 0.02, 0.0));
                n = normalize(cross(df, ds));
                vEdge = aS * (1.0 - uScallop * sin(3.14159 * aF));
              } else {
                int i = int(aRay);
                vec3 c = rayPoint(i, aS);
                vec3 T = normalize(rayPoint(i, min(aS + 0.01, 1.0)) - rayPoint(i, max(aS - 0.01, 0.0)));
                vec3 B = normalize(cross(T, vec3(0.0, 1.0, 0.0)));
                vec3 N = cross(B, T);
                float r = uRad[i] * mix(1.0, 0.1, pow(aS, 1.3));
                n = B * cos(aF) + N * sin(aF);
                p = c + n * r;
                vEdge = 0.0;
              }
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix) * n);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            uniform float uRoar;
            varying vec3 vW; varying vec3 vN; varying float vS; varying float vF; varying float vKind; varying float vEdge;
            void main(){
              vec3 n = normalize(vN);
              if (!gl_FrontFacing) n = -n;
              vec3 V = normalize(cameraPosition - vW);
              vec3 c; vec3 glow = vec3(0.0);
              if (vKind < 0.5) {
                // membrane: dark, thin, veined; light bleeds through it from behind
                float veins = smoothstep(0.06, 0.0, abs(fract(vF * 3.0 + snoise(vec3(vS * 6.0, vF * 5.0, 1.0)) * 0.25) - 0.5) - 0.44);
                vec3 albedo = mix(vec3(0.025, 0.045, 0.07), vec3(0.08, 0.11, 0.15), veins * 0.8 + vS * 0.2);
                c = shadeWater(albedo, n, vW);
                c += lampLight(vW, n) * pow(max(dot(reflect(-uLampDir, n), V), 0.0), 10.0) * 0.5;
                float through = pow(max(dot(-V, n), 0.0), 1.5);
                glow += vec3(0.2, 0.55, 0.95) * (through * 0.07 + veins * 0.05) * (1.0 + uRoar * 0.4);
                // bioluminescent trailing edge, beaded
                float edge = smoothstep(0.8, 0.98, vS) * step(0.02, vF) * step(vF, 0.98);
                float beads = smoothstep(0.35, 0.1, abs(fract(vF * 6.0) - 0.5));
                glow += vec3(0.3, 0.8, 1.0) * edge * (0.25 + beads * 0.7) * (0.55 + uRoar * 0.45);
                c += vec3(1.0, 0.45, 0.18) * max(-n.y, 0.0) * albedo * 1.2;
              } else {
                // bone: dark at the root, pale toward the tip, glossy
                vec3 albedo = mix(vec3(0.05, 0.06, 0.08), vec3(0.42, 0.44, 0.47), smoothstep(0.1, 1.0, vS));
                c = shadeWater(albedo, n, vW);
                c += lampLight(vW, n) * pow(max(dot(reflect(-uLampDir, n), V), 0.0), 26.0) * 1.6;
                c += vec3(0.25, 0.5, 0.85) * pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.25;
                glow += vec3(0.3, 0.8, 1.0) * smoothstep(0.88, 1.0, vS) * (0.6 + uRoar * 0.35);
              }
              gl_FragColor = vec4(fogWater(c, vW) + glow * (1.0 - fogAmount(vW) * 0.45), 1.0);
            }`,
    };
    function finFanGeometry() {
        const pos = [], kind = [], ray = [], sA = [], fA = [], idx = [];
        let base = 0;
        const S = 26, F = 12;
        for (let r = 0; r < FIN_RAYS - 1; r++) {            // membrane between each pair of rays
            for (let i = 0; i <= S; i++) for (let j = 0; j <= F; j++) { pos.push(0, 0, 0); kind.push(0); ray.push(r); sA.push(i / S); fA.push(j / F); }
            for (let i = 0; i < S; i++) for (let j = 0; j < F; j++) {
                const a = base + i * (F + 1) + j, b = a + F + 1;
                idx.push(a, b, a + 1, b, b + 1, a + 1);
            }
            base += (S + 1) * (F + 1);
        }
        const RS = 30, RR = 8;
        for (let r = 0; r < FIN_RAYS; r++) {                // a tapered bone along each ray
            for (let i = 0; i <= RS; i++) for (let j = 0; j <= RR; j++) { pos.push(0, 0, 0); kind.push(1); ray.push(r); sA.push(i / RS); fA.push((j / RR) * Math.PI * 2); }
            for (let i = 0; i < RS; i++) for (let j = 0; j < RR; j++) {
                const a = base + i * (RR + 1) + j, b = a + RR + 1;
                idx.push(a, b, a + 1, b, b + 1, a + 1);
            }
            base += (RS + 1) * (RR + 1);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
        g.setAttribute('aRay', new THREE.Float32BufferAttribute(ray, 1));
        g.setAttribute('aS', new THREE.Float32BufferAttribute(sA, 1));
        g.setAttribute('aF', new THREE.Float32BufferAttribute(fA, 1));
        g.setIndex(idx);
        return g;
    }
    const fanGeo = finFanGeometry();
    const FAN = {
        // angles fan from straight out (+x) back toward the tail (+z)
        wing: { ang: [-0.22, 0.22, 0.58, 0.94, 1.3], len: [11.0, 10.0, 8.7, 7.1, 5.2], rad: [0.34, 0.2, 0.17, 0.15, 0.13], curl: 0.38, arch: 1.3, scallop: 0.2 },
        paddle: { ang: [-0.1, 0.3, 0.65, 1.0, 1.3], len: [4.8, 4.4, 3.8, 3.1, 2.3], rad: [0.18, 0.12, 0.1, 0.09, 0.08], curl: 0.3, arch: 0.5, scallop: 0.18 },
        // a forked tail fan, pointing straight back
        tail: { ang: [0.55, 1.05, 1.5708, 2.09, 2.59], len: [6.2, 4.6, 3.3, 4.6, 6.2], rad: [0.2, 0.13, 0.12, 0.13, 0.2], curl: 0.0, arch: 0.0, scallop: 0.15 },
    };
    const fins = [];
    const addFan = (kind, s, sx) => {
        const f = FAN[kind];
        const mat = new THREE.ShaderMaterial({
            side: THREE.DoubleSide,
            uniforms: {
                ...U, uRoar: roarU, uBeastSelf: { value: 1 },
                uAng: { value: f.ang.slice() }, uLen: { value: f.len.slice() }, uRad: { value: f.rad.slice() },
                uSpread: { value: 1 }, uBillow: { value: 0 }, uCurl: { value: f.curl }, uArch: { value: f.arch }, uScallop: { value: f.scallop },
            },
            ...finFanShader,
        });
        const m = new THREE.Mesh(fanGeo, mat);
        m.frustumCulled = false;
        m.scale.set(sx, 1, 1);
        m.userData = { s, sx, kind, u: mat.uniforms };
        group.add(m);
        fins.push(m);
    };
    [-1, 1].forEach((sx) => addFan('wing', 0.07, sx));
    [-1, 1].forEach((sx) => addFan('paddle', 0.4, sx));
    addFan('tail', 0.985, 1);

    /* ----- per-frame skinning ----- */
    const UP = new THREE.Vector3(0, 1, 0);
    const spinePts = Array.from({ length: LEV_RINGS }, () => new THREE.Vector3());
    const frames = Array.from({ length: LEV_RINGS }, () => ({ T: new THREE.Vector3(), S: new THREE.Vector3(), U: new THREE.Vector3() }));
    const tmpM = new THREE.Matrix4();
    const tmpO = new THREE.Object3D();
    const tmpV = new THREE.Vector3();
    const look = new THREE.Vector3();
    const negT = new THREE.Vector3();
    function skin(path, tau, t, camera, roar) {
        roarU.value = roar;
        for (let i = 0; i < LEV_RINGS; i++) path(tau - i * LEV_LAG, spinePts[i]);
        for (let i = 0; i < LEV_RINGS; i++) {
            const a = spinePts[Math.max(0, i - 1)], b = spinePts[Math.min(LEV_RINGS - 1, i + 1)];
            const f = frames[i];
            f.T.subVectors(a, b).normalize();
            f.S.crossVectors(f.T, UP).normalize();
            f.U.crossVectors(f.S, f.T).normalize();
        }
        let k = 0;
        for (let i = 0; i < LEV_RINGS; i++) {
            const s = i / (LEV_RINGS - 1);
            const r = levRadius(s);
            const f = frames[i];
            const c = spinePts[i];
            for (let j = 0; j <= LEV_RADIAL; j++) {
                const [sx, sy] = levSection((j / LEV_RADIAL) * Math.PI * 2, r);
                pos[k * 3] = c.x + f.S.x * sx + f.U.x * sy;
                pos[k * 3 + 1] = c.y + f.S.y * sx + f.U.y * sy;
                pos[k * 3 + 2] = c.z + f.S.z * sx + f.U.z * sy;
                tan[k * 3] = f.T.x; tan[k * 3 + 1] = f.T.y; tan[k * 3 + 2] = f.T.z;
                k++;
            }
        }
        bg.attributes.position.needsUpdate = true;
        bg.attributes.aTan.needsUpdate = true;
        bg.computeVertexNormals();
        // head: rides the front of the spine; near you it glances over, and when it roars it lunges
        const f0 = frames[0];
        head.position.copy(spinePts[0]).addScaledVector(f0.T, 0.2 * LEV_HEAD_SCALE);
        const toCam = tmpV.copy(camera.position).sub(head.position);
        const dist = toCam.length();
        toCam.multiplyScalar(1 / dist);
        const glance = 0.25 * Math.max(0, 1 - Math.abs(head.position.x - camera.position.x) / 30);
        look.copy(f0.T).addScaledVector(toCam, glance * (1 - roar) + 1.35 * roar).normalize();
        head.position.addScaledVector(toCam, roar * 3.5);
        look.add(head.position);
        head.lookAt(look);
        head.rotateX(-0.25 * roar);                      // rears its head back as the jaw drops
        jawU.value = (0.1 + 0.12 * (0.5 + 0.5 * Math.sin(t * 0.7))) * (1 - roar) + 0.95 * roar;
        head.updateMatrixWorld(true);
        invModel.copy(headBox.matrixWorld).invert();
        headMat.uniforms.uModel.value.copy(headBox.matrixWorld);
        headMat.uniforms.uProj.value.copy(camera.projectionMatrix);
        // dorsal blades + sail
        for (let n = 0; n < SPINES; n++) {
            const s = 0.05 + (n / (SPINES - 1)) * 0.82;
            const i = Math.round(s * (LEV_RINGS - 1));
            const f = frames[i];
            const r = levRadius(s);
            tmpO.position.copy(spinePts[i]).addScaledVector(f.U, r * 1.12);
            tmpM.makeBasis(f.S, f.U, negT.copy(f.T).negate());
            tmpO.quaternion.setFromRotationMatrix(tmpM);
            tmpO.rotateX(0.6 + 0.08 * Math.sin(t * 2.0 + n * 0.4));
            const h = (0.8 + 2.2 * Math.sin(Math.PI * Math.min(1, s / 0.86))) * (n % 4 === 0 ? 1.3 : 1);
            tmpO.scale.set(r * 0.8, h, r * 0.8);
            tmpO.updateMatrix();
            spines.setMatrixAt(n, tmpO.matrix);
            const tip = negT.set(0, 1, 0).applyQuaternion(tmpO.quaternion);
            sailPos.set([tmpO.position.x, tmpO.position.y - r * 0.12, tmpO.position.z,
                tmpO.position.x + tip.x * h * 0.95, tmpO.position.y + tip.y * h * 0.95, tmpO.position.z + tip.z * h * 0.95], n * 6);
        }
        spines.instanceMatrix.needsUpdate = true;
        sailGeo.attributes.position.needsUpdate = true;
        // fins
        fins.forEach((m) => {
            const { s, sx, kind } = m.userData;
            const i = Math.min(LEV_RINGS - 1, Math.round(s * (LEV_RINGS - 1)));
            const f = frames[i];
            const r = levRadius(s);
            m.position.copy(spinePts[i]);
            tmpM.makeBasis(f.S, f.U, negT.copy(f.T).negate());
            m.quaternion.setFromRotationMatrix(tmpM);
            const u = m.userData.u;
            if (kind === 'tail') {
                m.rotateZ(Math.sin(t * 1.4) * 0.3);
                u.uSpread.value = 0.95 + 0.05 * Math.sin(t * 1.4);
                u.uBillow.value = Math.cos(t * 1.4) * 0.5;
                return;
            }
            m.position.addScaledVector(f.S, sx * r * 0.82).addScaledVector(f.U, kind === 'wing' ? r * 0.15 : -r * 0.3);
            if (kind === 'wing') {
                // slow, heavy strokes: the rays fold in on the upstroke and fan out on the downstroke,
                // and the membrane cups against the water; flared wide open when it roars
                const ph = t * 0.85;
                const stroke = Math.sin(ph);
                m.rotateZ(sx * (0.1 + 0.6 * stroke * (1 - roar) - 0.55 * roar));
                m.rotateY(sx * (-0.3 + 0.35 * roar));
                u.uSpread.value = (0.78 + 0.22 * (0.5 - 0.5 * Math.cos(ph))) * (1 - roar) + 1.08 * roar;
                u.uBillow.value = -Math.cos(ph) * 1.1 * (1 - roar) + 0.4 * roar;
            } else {
                const ph = t * 1.2 + 1.3;
                m.rotateZ(sx * (0.4 + 0.3 * Math.sin(ph)));
                m.rotateY(sx * -0.6);
                u.uSpread.value = 0.85 + 0.15 * Math.sin(ph);
                u.uBillow.value = -Math.cos(ph) * 0.5;
            }
        });
    }
    group.userData = { skin, head };
    return group;
}

class Leviathan {
    constructor(U) {
        this.species = 'leviathan';
        this.object = makeLeviathan(U);
        this.focus = new THREE.Vector3();
        this.radius = 8;
        this.tau = 0;
        this.roared = false;
        this.roarT = undefined;
        this.tmp = new THREE.Vector3();
        const base = y(10935);
        const D = 24;   // seconds for the head to complete its arc
        // it erupts from the trench far away, arcs up and toward you, then dives back into the abyss
        this.path = (tt, out) => {
            const p = tt / D;
            const arc = Math.sin(Math.PI * Math.min(1, Math.max(0, p)));
            return out.set(
                -78 + 156 * p,
                base - 12 + 15.2 * arc + Math.sin(tt * 0.9) * 0.4,
                -40 + 27 * arc + Math.sin(tt * 0.5) * 1.5,
            );
        };
        this.D = D;
    }
    update(t, dt, ctx) {
        const near = ctx.camY < y(9800);
        if (near && !this.object.visible) { this.tau = 3; this.roared = false; this.roarT = undefined; }
        this.object.visible = near;
        if (!near) { if (ctx.U) ctx.U.uBeast.value.w = 0; return; }
        this.tau += dt;
        const tailTime = LEV_RINGS * LEV_LAG;
        if (this.tau > this.D + tailTime + 14) { this.tau = 0; this.roared = false; this.roarT = undefined; }
        // roar at the top of the arc, when it is closest to you
        if (!this.roared && this.tau > this.D * 0.47) { this.roared = true; this.roarT = 0; if (ctx.fx) ctx.fx.roar = true; }
        let roar = 0;
        if (this.roarT !== undefined && this.roarT < 3.6) {
            this.roarT += dt;
            const r = this.roarT;
            roar = r < 0.45 ? r / 0.45 : r < 2.2 ? 1 : Math.max(0, 1 - (r - 2.2) / 1.4);
            roar = roar * roar * (3 - 2 * roar);
            if (ctx.fx) ctx.fx.shake = Math.max(ctx.fx.shake, roar * 0.25);
        }
        this.tau -= dt * roar * 0.88;   // it all but stops mid-arc while it roars at you
        this.object.userData.skin(this.path, this.tau, t, ctx.camera, roar);
        const head = this.object.userData.head;
        this.focus.copy(head.position);
        if (ctx.U) {
            head.localToWorld(this.tmp.set(0, -0.1, 1.6));
            ctx.U.uBeast.value.set(this.tmp.x, this.tmp.y, this.tmp.z, 0.3 + roar * 3.4);
        }
    }
}

/* =========================================================
   Atolla jellyfish (deep red, with a spinning blue alarm ring)
   ========================================================= */
class Atollas {
    constructor(U, count) {
        this.species = 'atolla';
        this.object = new THREE.Group();
        this.items = [];
        for (let i = 0; i < count; i++) {
            const j = makeJellyfish(U, { color: '#c0283a', color2: '#ff5a3a', size: rand(0.9, 1.5), flash: 1 });
            j.userData.base = new THREE.Vector3(rand(6, 14), rand(y(7800), y(5000)), rand(-16, -6));
            this.object.add(j);
            this.items.push(j);
        }
        this.focus = new THREE.Vector3();
        this.radius = 2.5;
    }
    update(t, dt, ctx) {
        this.band = [y(5000), y(7800)];
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        let best = Infinity;
        this.items.forEach((j, i) => {
            const b = j.userData.base;
            j.position.set(b.x * (i % 2 ? -1 : 1) * 0.5 + (ctx.side ?? 1) * b.x * 0.5, b.y + Math.sin(t * 0.4 + i) * 0.6, b.z);
            j.rotation.set(0.2 * Math.sin(t * 0.3 + i), t * 0.05 + i, 0.15 * Math.cos(t * 0.25 + i));
            const d = Math.abs(j.position.y - ctx.camY);
            if (d < best) { best = d; this.focus.copy(j.position); }
        });
    }
}

/* =========================================================
   Dumbo octopus
   ========================================================= */
function makeDumbo(U) {
    const group = new THREE.Group();
    const skinFrag = /* glsl */`
        ${WATER}
        varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
        void main(){
          vec3 n = normalize(vN);
          if (!gl_FrontFacing) n = -n;
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - abs(dot(n, V)), 2.0);
          vec3 albedo = mix(vec3(0.95, 0.45, 0.36), vec3(1.0, 0.7, 0.58), smoothstep(-0.6, 1.2, vLocal.y));
          float ang = atan(vLocal.z, vLocal.x);
          albedo *= 1.0 - 0.25 * smoothstep(0.9, 1.0, cos(ang * 8.0)) * smoothstep(0.2, -0.6, vLocal.y);
          vec3 c = shadeWater(albedo, n, vW) * 0.9 + albedo * 0.04 + vec3(1.0, 0.6, 0.6) * fres * (0.2 + uLamp * 0.35);
          gl_FragColor = vec4(fogWater(c, vW), 1.0);
        }`;
    const vert = (body) => /* glsl */`
        uniform float uTime;
        varying vec3 vW; varying vec3 vN; varying vec3 vLocal;
        void main(){
          vec3 p = position;
          ${body}
          vLocal = position;
          vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * w;
        }`;
    const mantle = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), new THREE.ShaderMaterial({
        uniforms: { ...U },
        vertexShader: vert('p.y *= 1.12; p.y += 0.35; p.xz *= 1.0 + 0.04 * sin(uTime * 3.0);'),
        fragmentShader: skinFrag,
    }));
    group.add(mantle);
    // webbed skirt of arms
    const skirt = new THREE.Mesh(new THREE.SphereGeometry(1.05, 64, 18, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.4), new THREE.ShaderMaterial({
        uniforms: { ...U }, side: THREE.DoubleSide,
        vertexShader: vert(`
          float ang = atan(p.z, p.x);
          float low = smoothstep(0.0, -1.0, p.y);
          float pulse = sin(uTime * 2.2);
          p.xz *= 1.0 + low * (0.35 + 0.18 * pulse) + low * low * 0.12 * sin(ang * 8.0);
          p.y -= low * low * (0.25 - 0.12 * pulse) + low * 0.1 * (0.5 + 0.5 * cos(ang * 8.0));`),
        fragmentShader: skinFrag,
    }));
    group.add(skirt);
    // the "ears" that give it its name
    const ears = [];
    [-1, 1].forEach((s) => {
        const g = new THREE.CircleGeometry(0.55, 24);
        g.scale(1, 0.62, 1);
        g.translate(0.5, 0, 0);
        const ear = new THREE.Mesh(g, new THREE.ShaderMaterial({
            uniforms: { ...U }, side: THREE.DoubleSide,
            vertexShader: vert(''),
            fragmentShader: skinFrag,
        }));
        const pivot = new THREE.Group();
        pivot.position.set(s * 0.72, 1.05, 0);
        pivot.rotation.y = s < 0 ? Math.PI : 0;
        pivot.add(ear);
        group.add(pivot);
        ears.push(pivot);
    });
    // eyes
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x05030a });
    [-1, 1].forEach((s) => {
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), eyeMat);
        e.position.set(s * 0.42, 0.55, 0.86);
        group.add(e);
    });
    group.userData.ears = ears;
    return group;
}

class Dumbo {
    constructor(U) {
        this.species = 'dumbo';
        this.object = makeDumbo(U);
        this.object.scale.setScalar(0.9);
        this.focus = new THREE.Vector3();
        this.radius = 2.5;
    }
    update(t, dt, ctx) {
        this.band = [y(7300), y(7700)];
        const near = nearBand(ctx.camY, this.band);
        this.object.visible = near;
        if (!near) return;
        const o = this.object;
        const bob = Math.sin(t * 2.2) * 0.25;
        o.position.set((ctx.side ?? 1) * 6.5 + Math.sin(t * 0.17) * 1.5, clamp(ctx.camY, y(7700), y(7300)) + 0.5 + bob, -3 + Math.cos(t * 0.13));
        o.rotation.set(0.15 + Math.sin(t * 0.5) * 0.08, -0.4 * (ctx.side ?? 1) + Math.sin(t * 0.21) * 0.3, Math.sin(t * 0.4) * 0.08);
        o.userData.ears.forEach((e, i) => { e.rotation.z = Math.sin(t * 3.2 + i * Math.PI) * 0.0 + Math.sin(t * 3.2) * 0.55 * (i ? 1 : -1); });
        this.focus.copy(o.position);
    }
}


/* =========================================================
   Sharks: great white and hammerhead
   ========================================================= */
// --- Shark anatomy -------------------------------------------------------
// Bodies are lofted from cross-sections (width, back height, belly height, centre line)
// sampled from tail tip (t = 0) to snout (t = 1). Fins are curved, extruded outlines.
const SHARK_BODY = {
    white: {
        t:  [0.00, 0.08, 0.18, 0.34, 0.52, 0.66, 0.78, 0.88, 0.95, 1.00],
        w: [0.013, 0.039, 0.078, 0.175, 0.259, 0.279, 0.256, 0.196, 0.118, 0.028],
        ht: [0.013, 0.045, 0.091, 0.201, 0.292, 0.298, 0.262, 0.194, 0.112, 0.03],
        hb: [0.013, 0.039, 0.071, 0.175, 0.266, 0.266, 0.216, 0.142, 0.08, 0.022],
        yc: [0.012, 0.018, 0.018, 0.012, 0.000, 0.000, 0.000, 0.012, 0.024, 0.030],
    },
    hammer: {
        t:  [0.00, 0.08, 0.18, 0.34, 0.52, 0.66, 0.78, 0.88, 0.95, 1.00],
        w: [0.012, 0.030, 0.060, 0.132, 0.192, 0.204, 0.180, 0.132, 0.090, 0.060],
        ht: [0.012, 0.036, 0.072, 0.162, 0.228, 0.234, 0.198, 0.132, 0.072, 0.036],
        hb: [0.012, 0.030, 0.060, 0.138, 0.198, 0.198, 0.156, 0.096, 0.054, 0.030],
        yc: [0.012, 0.018, 0.018, 0.012, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000],
    },
};
const SHARK_LEN = 2.6; // half length; body runs z = -2.6 (tail) .. +2.6 (snout)

function sample(arr, ts, t) {
    const n = ts.length;
    for (let i = 0; i < n - 1; i++) {
        if (t <= ts[i + 1]) {
            const k = (t - ts[i]) / (ts[i + 1] - ts[i]);
            const p0 = arr[Math.max(0, i - 1)], p1 = arr[i], p2 = arr[i + 1], p3 = arr[Math.min(n - 1, i + 2)];
            const m1 = (p2 - p0) * 0.5, m2 = (p3 - p1) * 0.5;
            const k2 = k * k, k3 = k2 * k;
            return (2 * k3 - 3 * k2 + 1) * p1 + (k3 - 2 * k2 + k) * m1 + (-2 * k3 + 3 * k2) * p2 + (k3 - k2) * m2;
        }
    }
    return arr[n - 1];
}
function sharkSection(kind, t) {
    const b = SHARK_BODY[kind];
    const sc = SHARK_LEN * 0.95;
    return { w: sample(b.w, b.t, t) * sc, ht: sample(b.ht, b.t, t) * sc, hb: sample(b.hb, b.t, t) * sc, yc: sample(b.yc, b.t, t) * sc };
}
function sharkBody(kind) {
    const rings = 72, seg = 28;
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= rings; i++) {
        const t = i / rings;
        const z = -SHARK_LEN + 2 * SHARK_LEN * t;
        const { w, ht, hb, yc } = sharkSection(kind, t);
        for (let j = 0; j <= seg; j++) {
            const a = (j / seg) * Math.PI * 2;
            const s = Math.sin(a), c = Math.cos(a);
            // superellipse-ish: a little squarer at the belly, rounder on the back
            const h = s > 0 ? ht : hb;
            const xs = Math.sign(c) * Math.pow(Math.abs(c), s > 0 ? 0.9 : 0.8);
            pos.push(xs * w, yc + s * h, z);
            uv.push(j / seg, t);
        }
    }
    for (let i = 0; i < rings; i++) {
        for (let j = 0; j < seg; j++) {
            const a = i * (seg + 1) + j, b = a + seg + 1;
            idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g.toNonIndexed();
}
// A curved fin outline: leading edge bows forward, trailing edge is concave (falcate).
function finShape({ span, chord, sweep, bow = 0.25, hollow = 0.3, tipRound = 0.012 }) {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.bezierCurveTo(chord * -0.05, span * 0.45, sweep - chord * bow, span * 0.95, sweep - tipRound, span);
    s.quadraticCurveTo(sweep + tipRound * 0.5, span * 1.005, sweep + tipRound, span - tipRound * 1.5);
    s.bezierCurveTo(sweep - chord * hollow * 0.2, span * 0.55, chord - chord * hollow, span * 0.2, chord, 0);
    s.lineTo(0, 0);
    return s;
}
// Place an outline in 3D: shape-x along `chord`, shape-y along `span`, extruded for thickness.
function placeFin(shape, chordDir, spanDir, root, thick = 0.05) {
    const g = new THREE.ExtrudeGeometry(shape, {
        depth: thick, bevelEnabled: true, bevelThickness: thick * 0.45, bevelSize: thick * 0.45, bevelSegments: 2, curveSegments: 18,
    });
    g.translate(0, 0, -thick / 2);
    const C = chordDir.clone().normalize();
    const S = spanDir.clone().normalize();
    const T = new THREE.Vector3().crossVectors(C, S).normalize();
    const S2 = new THREE.Vector3().crossVectors(T, C).normalize();
    const m = new THREE.Matrix4().makeBasis(C, S2, T).setPosition(root);
    g.applyMatrix4(m);
    return g.index ? g.toNonIndexed() : g;
}
function tagFin(g, v) {
    g.setAttribute('aFin', new THREE.Float32BufferAttribute(new Array(g.attributes.position.count).fill(v), 1));
    return g;
}

function sharkGeometry(kind) {
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const back = V(0, 0, -1);
    const top = (z) => { const t = (z + SHARK_LEN) / (2 * SHARK_LEN); const s = sharkSection(kind, t); return s.yc + s.ht; };
    const bot = (z) => { const t = (z + SHARK_LEN) / (2 * SHARK_LEN); const s = sharkSection(kind, t); return s.yc - s.hb; };
    const side = (z) => { const t = (z + SHARK_LEN) / (2 * SHARK_LEN); return sharkSection(kind, t).w; };
    const parts = [tagFin(sharkBody(kind), 0)];
    const fin = (shape, C, S, root, thick, tag = 1) => parts.push(tagFin(placeFin(shape, C, S, root, thick), tag));

    if (kind === 'white') {
        fin(finShape({ span: 0.95, chord: 0.85, sweep: 0.68, hollow: 0.45, bow: 0.18 }), back, V(0, 1, 0), V(0, top(0.75) - 0.05, 0.75), 0.06);
        [-1, 1].forEach((sx) => fin(finShape({ span: 1.2, chord: 0.72, sweep: 0.85, hollow: 0.4, bow: 0.18 }), V(sx * 0.15, -0.05, -1), V(sx, -0.42, -0.3), V(sx * side(1.05) * 0.7, bot(1.05) * 0.55, 1.05), 0.035, 2));
        [-1, 1].forEach((sx) => fin(finShape({ span: 0.4, chord: 0.38, sweep: 0.25 }), back, V(sx * 0.6, -1, -0.2), V(sx * 0.12, bot(-0.9) * 0.85, -0.9), 0.04));
        fin(finShape({ span: 0.28, chord: 0.26, sweep: 0.2 }), back, V(0, 1, 0), V(0, top(-1.55) - 0.02, -1.55), 0.035);
        fin(finShape({ span: 0.26, chord: 0.24, sweep: 0.2 }), back, V(0, -1, 0), V(0, bot(-1.6) + 0.02, -1.6), 0.035);
        // near-symmetric crescent tail, like a great white's
        fin(finShape({ span: 1.14, chord: 0.46, sweep: 0.95, hollow: 0.62, bow: 0.12, tipRound: 0.004 }), back, V(0, 1, -0.6), V(0, 0.03, -2.35), 0.04, 3);
        fin(finShape({ span: 1.0, chord: 0.42, sweep: 0.84, hollow: 0.62, bow: 0.12, tipRound: 0.004 }), back, V(0, -1, -0.6), V(0, 0.01, -2.35), 0.04, 3);
    }
    if (kind === 'hammer') {
        // tall, sickle-shaped first dorsal
        fin(finShape({ span: 1.2, chord: 0.64, sweep: 0.66, hollow: 0.55, bow: 0.12 }), back, V(0, 1, 0), V(0, top(0.55) - 0.05, 0.55), 0.06);
        [-1, 1].forEach((sx) => fin(finShape({ span: 0.78, chord: 0.52, sweep: 0.48, hollow: 0.3 }), V(sx * 0.1, 0, -1), V(sx, -0.38, -0.35), V(sx * side(1.0) * 0.7, bot(1.0) * 0.55, 1.0), 0.05, 2));
        fin(finShape({ span: 0.42, chord: 0.36, sweep: 0.3, hollow: 0.4 }), back, V(0, 1, 0), V(0, top(-1.45) - 0.02, -1.45), 0.035);
        fin(finShape({ span: 0.42, chord: 0.36, sweep: 0.3, hollow: 0.4 }), back, V(0, -1, 0), V(0, bot(-1.5) + 0.02, -1.5), 0.035);
        // heterocercal tail: long upper lobe
        fin(finShape({ span: 1.35, chord: 0.38, sweep: 1.25, hollow: 0.62, bow: 0.1 }), back, V(0, 1, -1.2), V(0, 0.03, -2.35), 0.05, 3);
        fin(finShape({ span: 0.55, chord: 0.32, sweep: 0.34, hollow: 0.4 }), back, V(0, -1, -0.4), V(0, 0.0, -2.3), 0.05, 3);
        // the cephalofoil ("hammer"), seen from above, with the eyes at its tips
        const h = new THREE.Shape();
        h.moveTo(-1.3, 0.05);
        h.bezierCurveTo(-0.9, 0.22, -0.35, 0.3, -0.12, 0.36);
        h.quadraticCurveTo(0, 0.3, 0.12, 0.36);
        h.bezierCurveTo(0.35, 0.3, 0.9, 0.22, 1.3, 0.05);
        h.quadraticCurveTo(1.38, -0.12, 1.22, -0.2);
        h.bezierCurveTo(0.9, -0.22, 0.45, -0.32, 0.24, -0.55);
        h.lineTo(-0.24, -0.55);
        h.bezierCurveTo(-0.45, -0.32, -0.9, -0.22, -1.22, -0.2);
        h.quadraticCurveTo(-1.38, -0.12, -1.3, 0.05);
        const head = placeFin(h, V(1, 0, 0), V(0, 0, 1), V(0, 0.03, 2.3), 0.11);
        parts.push(tagFin(head, 4));
    }
    // eyes: real geometry sitting on the skin (aFin 6)
    const eyeSpots = {
        white: { z: 1.95, r: 0.064 },
    };
    if (kind === 'hammer') {
        [-1, 1].forEach((sx) => { let e = new THREE.SphereGeometry(0.068, 14, 10); e.translate(sx * 1.31, 0.03, 2.31); parts.push(tagFin(e.toNonIndexed(), 6)); });
    } else {
        const { z, r } = eyeSpots[kind];
        const sec = sharkSection(kind, (z + SHARK_LEN) / (2 * SHARK_LEN));
        [-1, 1].forEach((sx) => {
            let e = new THREE.SphereGeometry(r, 14, 10);
            e.scale(0.72, 0.95, 1.15);
            e.translate(sx * sec.w * 0.91, sec.yc + sec.ht * 0.3, z);
            parts.push(tagFin(e.toNonIndexed(), 6));
        });
    }
    parts.forEach((g) => { if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(g.attributes.position.count * 2).fill(0), 2)); });
    return mergeGeometries(parts);
}

const SHARK_SKIN = {
    white: /* glsl */`
        // fine skin grain and a faint bump, so it doesn't read as smooth plastic
        float grain = snoise(vLocal * 26.0) * 0.5 + 0.5;
        n = normalize(n + vec3(snoise(vLocal * 34.0), snoise(vLocal * 34.0 + 7.1), snoise(vLocal * 34.0 + 13.7)) * 0.025);
        // the countershading line: sharp but ragged, with lobes and blotches, rising over the head
        float e1 = snoise(vLocal * vec3(1.3, 2.2, 1.7)) * 0.075;
        float e2 = snoise(vLocal * vec3(4.5, 7.0, 5.5)) * 0.028;
        float edge = vLocal.y + 0.02 + sin(vLocal.z * 2.2 + 1.0) * 0.035 + e1 + e2 + smoothstep(1.2, 2.1, vLocal.z) * 0.03;
        float mott = snoise(vLocal * vec3(2.6, 4.5, 2.6)) * 0.5 + 0.5;
        vec3 back = mix(vec3(0.19, 0.215, 0.24), vec3(0.29, 0.305, 0.32), mott) * vec3(1.03, 1.0, 0.95);  // slate with a bronze cast
        back *= (0.9 + 0.1 * grain) * (1.0 - smoothstep(0.08, 0.4, vLocal.y) * 0.18);              // darker along the spine
        vec3 belly = vec3(0.84, 0.85, 0.85) * (0.975 + 0.025 * grain);
        float k = smoothstep(-0.012, 0.012, edge);
        vec3 albedo = mix(belly, back, k);
        albedo *= 1.0 - smoothstep(0.0, 0.025, edge) * smoothstep(0.09, 0.025, edge) * 0.14;      // darker rim above the line
        // old scratches and bite scars
        float scr = 1.0 - abs(snoise(vec3(vLocal.z * 1.6 + vLocal.y * 0.7, vLocal.y * 7.5, vLocal.x * 4.0)));
        float scar = smoothstep(0.988, 0.997, scr) * step(-0.5, vLocal.z) * smoothstep(0.35, 0.6, snoise(vLocal * 0.9 + 3.0));   // only in a few patches
        albedo = mix(albedo, mix(vec3(0.42, 0.44, 0.46), vec3(0.95), 1.0 - k), scar * 0.3);
        // ampullae of Lorenzini: rows of dark pores on the snout
        vec2 pg = vec2(vLocal.z * 55.0, atan(vLocal.y, vLocal.x) * 14.0);
        float pr = fract(sin(dot(floor(pg), vec2(12.9898, 78.233))) * 43758.5);
        float pore = smoothstep(0.14, 0.05, length(fract(pg) - 0.5 + (pr - 0.5) * 0.4)) * step(0.7, pr) * smoothstep(2.25, 2.45, vLocal.z);
        albedo *= 1.0 - pore * 0.3;
        if (vFin > 1.5 && vFin < 2.5) {
          // pectorals: slate on top, white beneath with the great white's black tips
          albedo = mix(belly * 0.93, back * 0.85, smoothstep(-0.15, 0.15, vNr.y));
          albedo = mix(albedo, vec3(0.05), smoothstep(0.75, 1.05, length(vLocal.xz - vec2(0.0, 0.9)) / 1.2) * step(vNr.y, 0.0));
        } else if (vFin > 0.5 && vFin < 3.5) albedo = mix(albedo, back * 0.75, 0.5);
        float gloss = 0.7;`,
    hammer: /* glsl */`
        float edge = vLocal.y + 0.1 + snoise(vLocal * 2.0) * 0.04;
        vec3 back = mix(vec3(0.42, 0.4, 0.34), vec3(0.5, 0.48, 0.41), snoise(vLocal * 1.6) * 0.5 + 0.5);
        vec3 albedo = mix(vec3(0.84, 0.84, 0.8), back, smoothstep(-0.1, 0.08, edge));
        if (vFin > 3.5 && vFin < 4.5) albedo = mix(back, vec3(0.78, 0.78, 0.74), step(vNr.y, -0.2));
        if (vFin > 0.5 && vFin < 3.5) albedo = mix(albedo, back * 0.85, 0.4);
        float gloss = 0.85;`,
};

function makeShark(U, kind) {
    const uniforms = {
        ...U,
        uBeat: { value: Math.random() * 6 },      // tail-beat phase (integrated on the CPU)
        uAmp: { value: 0.18 },
        uBend: { value: 0 },
        uGape: { value: 0.1 },
        // mouth crescent: front z, how far the corners sweep back, angular half-span, enabled
        uMouth: { value: kind === 'white' ? new THREE.Vector4(2.3, 1.82, -0.23, -0.15) : new THREE.Vector4(2.16, 1.76, -0.19, -0.16) },  // front z, corner z, mouth height at the corner, at the front
    };
    const mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms,
        vertexShader: /* glsl */`
            uniform float uBeat, uAmp, uBend, uGape;
            attribute float aFin;
            varying vec3 vW; varying vec3 vN; varying vec3 vNr; varying vec3 vT; varying vec3 vLocal; varying float vFin; varying float vU;
            void main(){
              vec3 p = position;
              float u = (2.6 - position.z) / 5.2;                      // 0 snout .. 1 tail root, >1 caudal fin
              float uc = clamp(u, 0.0, 1.6);
              // carangiform swimming: the travelling wave grows steeply over the rear third
              float env = 0.03 + 0.97 * pow(min(uc, 1.3), 2.4);
              float wave = uBeat - uc * 4.4;
              float lat = sin(wave) * uAmp * env;
              lat -= sin(uBeat) * uAmp * 0.07 * smoothstep(0.4, 0.0, uc);   // head counter-yaw
              // the caudal fin flexes and lags; the heterocercal upper lobe bends the most
              float finFlex = smoothstep(0.9, 1.3, uc);
              lat += sin(wave - 0.9) * uAmp * 0.6 * finFlex * (1.0 + clamp(position.y, 0.0, 1.5) * 0.6);
              // turning: the whole body curves into the turn
              lat += uBend * (uc - 0.3) * (uc - 0.3) * 1.7;
              p.x += lat;
              float slope = (cos(wave) * uAmp * env * 4.4 + uBend * 2.0 * (uc - 0.3) * 1.7) / 5.2;
              vec3 nn = normalize(vec3(normal.x, normal.y, normal.z - normal.x * slope));
              vLocal = position; vFin = aFin; vU = u; vNr = normal;
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix) * nn);
              vT = normalize(mat3(modelMatrix) * vec3(-slope, 0.0, 1.0));
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            uniform float uGape; uniform vec4 uMouth;
            varying vec3 vW; varying vec3 vN; varying vec3 vNr; varying vec3 vT; varying vec3 vLocal; varying float vFin; varying float vU;
            void main(){
              vec3 n = normalize(vN);
              if (!gl_FrontFacing) n = -n;
              vec3 V = normalize(cameraPosition - vW);
              // eyes: glossy black with a deep blue iris ring and a sharp catch-light
              if (vFin > 5.5 && vFin < 6.5) {
                float rim = pow(1.0 - max(dot(n, V), 0.0), 2.0);
                vec3 c = vec3(0.005, 0.008, 0.012) + vec3(0.03, 0.06, 0.1) * rim;
                vec3 Ls = normalize(vec3(0.25, 1.0, 0.35));
                c += vec3(0.9, 0.97, 1.0) * pow(max(dot(reflect(-Ls, n), V), 0.0), 140.0) * (0.15 + sunAt(vW.y) * 0.6);
                c += vec3(0.9, 0.97, 1.0) * pow(max(dot(reflect(-uLampDir, n), V), 0.0), 90.0) * uLamp * 2.0;
                gl_FragColor = vec4(fogWater(c, vW), 1.0);
                return;
              }
              ${SHARK_SKIN[kind]}
              float mouthM = 0.0; vec3 mouthC = vec3(0.0);
              if (vFin < 0.5 && uMouth.y > 0.0) {
                // a straight mouth: a flat, slightly tilted cut through the lower jaw. From the side it is
                // a straight line; underneath, the two sides meet in a straight line across the jaw.
                float zc = uMouth.y, zf = uMouth.x;
                float k = (uMouth.w - uMouth.z) / (zf - zc);                 // tilt of the cut
                float yl = uMouth.z + k * (vLocal.z - zc);
                if (vLocal.z > zc - 0.05 && vLocal.z < zf + 0.2 && vLocal.y < 0.0) {
                  vec3 np = normalize(vec3(0.0, 1.0, -k));
                  float cs = dot(normalize(vNr), np);
                  float dd = (vLocal.y - yl) * inversesqrt(1.0 + k * k) / max(sqrt(max(1.0 - cs * cs, 0.0)), 0.2);
                  float aa = fwidth(dd) * 1.5 + 1e-5;
                  float fz = smoothstep(zc - 0.04, zc + 0.16, vLocal.z);        // rounded corners
                  float open = (0.034 + 0.016 * uGape) * fz;
                  float seam = smoothstep(open + aa * 2.0, open - aa, abs(dd)) * smoothstep(zc - 0.05, zc - 0.03, vLocal.z);
                  float q = dd / max(open, 1e-4);                               // +1 upper jaw edge, -1 lower
                  // inside the mouth: dark red throat, pink gums along both jaws
                  vec3 throat = mix(vec3(0.05, 0.01, 0.015), vec3(0.26, 0.05, 0.06), smoothstep(0.3, 0.75, abs(q)));
                  vec3 inner = mix(throat, vec3(0.62, 0.36, 0.37), smoothstep(0.6, 0.85, q));      // upper gum
                  inner = mix(inner, vec3(0.55, 0.32, 0.33), smoothstep(-0.65, -0.88, q));          // lower gum
                  // teeth: broad triangles hanging from the upper gum, slender spikes rising from the lower
                  float sl = vLocal.z + abs(vLocal.x) * 0.6;                     // runs along the jaw
                  float tk = sl * 17.0, fr = fract(tk);
                  float hsh = fract(sin(floor(tk) * 37.7) * 4375.5);
                  float tri = 1.0 - abs(fr - 0.5) * 2.0;                           // 1 at a tooth's centre
                  float tipU = 0.72 - (0.3 + 0.3 * hsh) * pow(tri, 1.1) + sin(fr * 70.0) * 0.025 * tri;   // serrated edges            // uneven lengths              // how far down this tooth reaches
                  float upper = smoothstep(tipU - 0.1, tipU + 0.12, q) * smoothstep(0.86, 0.74, q) * smoothstep(0.15, 0.35, tri) * step(0.12, hsh);
                  float frl = fract(tk + 0.5), tril = 1.0 - abs(frl - 0.5) * 2.0;
                  float tipL = -0.78 + pow(tril, 2.6) * 0.3;                       // narrower, pointed
                  float lower = smoothstep(tipL + 0.1, tipL - 0.1, q) * smoothstep(-0.88, -0.76, q) * smoothstep(0.35, 0.6, tril) * 0.8;
                  float teethOn = smoothstep(zc + 0.04, zc + 0.14, vLocal.z);
                  vec3 toothC = mix(vec3(0.7, 0.64, 0.58), vec3(0.93, 0.92, 0.88), smoothstep(0.75, 0.25, q)) * (0.72 + 0.28 * tri);   // ivory, darker at the root and edges
                  inner = mix(inner, inner * vec3(0.8, 0.6, 0.62), smoothstep(0.4, 0.0, tri) * smoothstep(0.6, 0.85, q) * 0.6);   // grooves between tooth roots
                  inner = mix(inner, toothC, max(upper, lower * 0.95) * teethOn);
                  albedo = mix(albedo, inner, seam);
                  mouthM = seam; mouthC = inner;
                  // lips: a pale lower lip catching light, a soft shadow under the upper lip
                  albedo = mix(albedo, albedo * vec3(1.05, 0.98, 0.98), smoothstep(-open - 0.015, -open, dd) * step(dd, -open) * fz);
                  // the upper lip overhangs: a soft shadow just above the line
                  albedo *= 1.0 - smoothstep(open + 0.012, open, dd) * step(open, dd) * 0.25 * smoothstep(zc - 0.05, zc + 0.05, vLocal.z);
                  // the upper lip fold: a soft crease a little above the mouth, running back past the corner
                  float fold = smoothstep(0.012, 0.0, abs(dd - open - 0.04 - (zf - vLocal.z) * 0.02)) * smoothstep(zc - 0.12, zc + 0.05, vLocal.z) * smoothstep(zf, zf - 0.2, vLocal.z);
                  albedo *= 1.0 - fold * 0.22;
                  // the lower jaw is pale
                  albedo = mix(albedo, vec3(0.88, 0.88, 0.87), smoothstep(-open, -open - 0.04, dd) * smoothstep(-open - 0.2, -open - 0.06, dd) * 0.4 * fz);
                }
              }
              if (vFin < 0.5) {
                // five gill slits on each flank
                float side = smoothstep(0.55, 0.75, abs(vNr.x));
                float gz = vLocal.z - 1.12;
                float slits = smoothstep(0.42, 0.47, abs(fract(gz * 9.0) - 0.5)) * step(0.0, gz) * step(gz, 0.55) * side * smoothstep(0.32, 0.1, abs(vLocal.y));
                albedo *= 1.0 - slits * 0.5;

              }
              vec3 c = shadeWater(albedo, n, vW);
              // the mouth sits under the head, in shade; a little fill keeps the gums and teeth readable
              c = mix(c, mouthC * (0.1 + 0.45 * sunAt(vW.y)) + c * 0.4, mouthM * 0.6);
              // soft sky light from above, dim bounce from below, so the form reads as a solid body
              c += albedo * mix(vec3(0.01, 0.02, 0.03), vec3(0.08, 0.13, 0.17), n.y * 0.5 + 0.5) * sunAt(vW.y);
              // dermal denticles give shark skin a streaky, anisotropic sheen along the body
              vec3 Ls = normalize(vec3(0.25, 1.0, 0.35));
              vec3 H = normalize(Ls + V);
              float th = dot(normalize(vT), H);
              float aniso = pow(sqrt(max(0.0, 1.0 - th * th)), 70.0) * max(dot(n, Ls), 0.0);
              c += vec3(0.7, 0.88, 1.0) * aniso * sunAt(vW.y) * 0.55 * gloss;
              vec3 Hl = normalize(-uLampDir + V);
              float thl = dot(normalize(vT), Hl);
              c += lampLight(vW, n) * pow(sqrt(max(0.0, 1.0 - thl * thl)), 60.0) * 1.6 * gloss;
              c += vec3(0.5, 0.75, 0.95) * pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.1 * sunAt(vW.y);
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    const mesh = new THREE.Mesh(sharkGeometry(kind), mat);
    mesh.frustumCulled = false;
    mesh.rotation.order = 'YXZ';
    return mesh;
}

/* ----- the great white: a sculpted, textured model (CC0, mint.gg) driven by the same swim ----- */
const SHARK_MODEL_LEN = 5.7;   // snout-to-tail-tip length in shark units (the body runs z = -2.6 .. 2.6)

function sharkModelMaterial(uniforms, tex) {
    uniforms.tDiff = { value: tex.map };
    uniforms.tNorm = { value: tex.normalMap };
    uniforms.tOrm = { value: tex.ormMap };
    return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */`
            uniform float uBeat, uAmp, uBend;
            varying vec3 vW; varying vec3 vN; varying vec3 vT; varying vec2 vUv; varying vec3 vLocal;
            void main(){
              vec3 p = position;
              float u = (2.6 - position.z) / 5.2;                      // 0 snout .. 1 tail root, >1 caudal fin
              float uc = clamp(u, 0.0, 1.15);
              // carangiform swimming: the head barely moves, the wave builds over the rear third
              float env = 0.02 + 0.98 * pow(uc, 2.5);
              float wave = uBeat - uc * 4.6;
              float lat = sin(wave) * uAmp * env;
              lat -= sin(uBeat) * uAmp * 0.08 * smoothstep(0.45, 0.0, uc);   // head counter-yaw
              // the tail fin lags the peduncle and the tall upper lobe sweeps furthest
              float finFlex = smoothstep(0.88, 1.08, uc);
              lat += sin(wave - 1.0) * uAmp * 0.55 * finFlex * (1.0 + clamp(position.y, 0.0, 1.5) * 0.7);
              // turning: the whole body curves into the turn
              lat += uBend * (uc - 0.3) * (uc - 0.3) * 1.7;
              p.x += lat;
              // a slight rotation of each cross-section follows the wave, so the flanks catch light as it swims
              float slope = (cos(wave) * uAmp * env * 4.6 + uBend * 2.0 * (uc - 0.3) * 1.7) / 5.2;
              vec3 nn = normalize(vec3(normal.x - slope * normal.z * 0.0, normal.y, normal.z - normal.x * slope));
              vUv = uv; vLocal = position;
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix) * nn);
              vT = normalize(mat3(modelMatrix) * vec3(-slope, 0.0, 1.0));
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform sampler2D tDiff, tNorm, tOrm;
            varying vec3 vW; varying vec3 vN; varying vec3 vT; varying vec2 vUv; varying vec3 vLocal;
            // normal mapping without stored tangents: build the frame from screen-space derivatives
            vec3 perturb(vec3 p, vec3 n, vec2 uv, vec3 mapN){
              vec3 dp1 = dFdx(p), dp2 = dFdy(p); vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
              vec3 dp2perp = cross(dp2, n), dp1perp = cross(n, dp1);
              vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
              vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
              float det = max(dot(T, T), dot(B, B));
              float sc = det == 0.0 ? 0.0 : inversesqrt(det);
              return normalize(T * sc * mapN.x + B * sc * mapN.y + n * mapN.z);
            }
            void main(){
              vec3 n = normalize(vN);
              if (!gl_FrontFacing) n = -n;
              vec3 V = normalize(cameraPosition - vW);
              vec3 albedo = texture2D(tDiff, vUv).rgb;
              vec3 orm = texture2D(tOrm, vUv).rgb;                       // r: occlusion, g: roughness
              vec3 mapN = texture2D(tNorm, vUv).xyz * 2.0 - 1.0;
              n = perturb(vW, n, vUv, mapN);
              float ao = mix(1.0, orm.r, 0.85), rough = clamp(orm.g, 0.15, 1.0);
              float sun = sunAt(vW.y);
              vec3 c = shadeWater(albedo, n, vW) * ao;
              // soft sky light from above, dim bounce from below
              c += albedo * mix(vec3(0.01, 0.02, 0.03), vec3(0.08, 0.13, 0.17), n.y * 0.5 + 0.5) * sun * ao;
              // wet-skin highlights, softened by the roughness map
              vec3 Ls = normalize(vec3(0.25, 1.0, 0.35));
              vec3 H = normalize(Ls + V);
              float shin = mix(90.0, 12.0, rough);
              c += vec3(0.75, 0.9, 1.0) * pow(max(dot(n, H), 0.0), shin) * (1.0 - rough) * sun * 0.6 * ao;
              // dermal denticles: a faint streaky sheen along the body
              float th = dot(normalize(vT), H);
              c += vec3(0.7, 0.88, 1.0) * pow(sqrt(max(0.0, 1.0 - th * th)), 70.0) * max(dot(n, Ls), 0.0) * sun * 0.3;
              vec3 Hl = normalize(-uLampDir + V);
              c += lampLight(vW, n) * pow(max(dot(n, Hl), 0.0), shin) * (1.0 - rough) * 1.4;
              c += vec3(0.5, 0.75, 0.95) * pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.1 * sun;
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
}

// GLB fetch, shared by every model swap: the first (only) mesh, its geometry baked to the scene
// node's transform, and its colour / normal / roughness textures.
const gltfCache = new Map();
function fetchModel(url) {
    if (!gltfCache.has(url)) {
        gltfCache.set(url, new Promise((resolve, reject) => new GLTFLoader().load(url, resolve, undefined, reject)).then((gltf) => {
            let src = null;
            gltf.scene.updateMatrixWorld(true);
            gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
            if (!src) throw new Error('no mesh in ' + url);
            const g = src.geometry.clone();
            g.applyMatrix4(src.matrixWorld);
            g.computeBoundingBox();
            const m = src.material;
            const tex = { map: m.map, normalMap: m.normalMap, ormMap: m.roughnessMap || m.metalnessMap || m.aoMap || m.map };
            [tex.map, tex.normalMap, tex.ormMap].forEach((t) => { if (t) t.anisotropy = 4; });
            return { g, tex };
        }));
    }
    return gltfCache.get(url);
}

function loadSharkModel(group, url) {
    return fetchModel(url).then(({ g: raw, tex }) => {
        const g = raw.clone();
        const bb = g.boundingBox;
        // snout at +z, tail at -z (as authored); centre it and scale it to the shark's length
        const k = SHARK_MODEL_LEN / (bb.max.z - bb.min.z);
        g.translate(-(bb.max.x + bb.min.x) / 2, -(bb.max.y + bb.min.y) / 2, -(bb.max.z + bb.min.z) / 2);
        g.scale(k, k, k);
        g.translate(0, 0, (SHARK_MODEL_LEN - 5.2) * -0.5);
        g.computeBoundingSphere();
        group.items.forEach((mesh) => {
            const old = mesh.geometry;
            mesh.geometry = g;
            mesh.material = sharkModelMaterial(mesh.material.uniforms, tex);   // same uniforms: the swim keeps driving it
            old.dispose();
        });
    });
}

/* ----- other animals: sculpted CC0 models (mint.gg), each with its own motion ----- */
// Motions run in the model's own frame. n is the position normalised to the model's half-extents
// (-1..1 on each axis, +z the head unless noted); uL is the longest half-extent, for amplitudes.
const MODEL_MOTION = {
    // manta: wing beats that ripple out to the tips, a slight undulation through the body
    manta: `
        float q = (1.0 - n.z) * 0.5;
        float ax = abs(n.x);
        float flap = sin(uTime * 1.25 + uPhase - ax * 1.5 - q * 0.6);
        p.y += flap * pow(ax, 1.5) * 0.4 * uL;
        p.y += sin(uTime * 1.25 + uPhase - q * 3.0) * 0.025 * uL;
        p.x += sin(uTime * 1.6 + uPhase - q * 5.0) * 0.04 * uL * smoothstep(0.55, 1.0, q) * step(ax, 0.12);`,
    // anglerfish: a lazy tail, a jaw that gapes and closes, fluttering fins, a bobbing lure
    angler: `
        float k = smoothstep(0.0, -1.0, n.z);
        p.x += sin(uTime * 1.7 - n.z * 2.5) * 0.07 * uL * k;
        float lr = smoothstep(0.55, 0.9, n.z) * smoothstep(0.15, 0.5, n.y);
        p.y += sin(uTime * 1.3) * 0.03 * uL * lr;
        p.x += sin(uTime * 0.9) * 0.035 * uL * lr;
        float jw = smoothstep(0.15, 0.85, n.z) * smoothstep(-0.05, -0.45, n.y);
        p.y -= (0.5 + 0.5 * sin(uTime * 0.55)) * 0.06 * uL * jw;
        float pf = smoothstep(0.55, 0.95, abs(n.x));
        p.z += sin(uTime * 4.0 + n.y * 3.0) * 0.035 * uL * pf;`,
    // dumbo octopus: flapping ear fins, a breathing, rippling skirt of arms
    dumbo: `
        float e = smoothstep(0.45, 0.85, abs(n.x)) * smoothstep(0.05, 0.45, n.y);
        p.y += sin(uTime * 3.2) * 0.13 * uL * e;
        p.z += cos(uTime * 3.2) * 0.035 * uL * e;
        float k = smoothstep(-0.3, -1.0, n.y);
        float ang = atan(n.z, n.x);
        p.y += sin(uTime * 2.2 + ang * 3.0) * 0.045 * uL * k;
        p.xz += (p.xz - uCen.xz) * 0.06 * sin(uTime * 2.2) * k;`,
};

function creatureModelMaterial(uniforms, tex, motion, extra = {}) {
    uniforms.tDiff = { value: tex.map };
    uniforms.tNorm = { value: tex.normalMap };
    uniforms.tOrm = { value: tex.ormMap };
    if (!uniforms.uPhase) uniforms.uPhase = { value: Math.random() * 6 };
    if (!uniforms.uBeat) uniforms.uBeat = { value: 0 };
    if (!uniforms.uAmp) uniforms.uAmp = { value: 0 };
    uniforms.uCen = { value: extra.cen };
    uniforms.uExt = { value: extra.ext };
    uniforms.uL = { value: Math.max(extra.ext.x, extra.ext.y, extra.ext.z) };
    uniforms.uLurePos = { value: extra.lure || new THREE.Vector3() };
    uniforms.uLureK = { value: extra.lure ? 1 : 0 };
    uniforms.uGlowPos = { value: extra.glowPos || new THREE.Vector3(0, 0, 1e5) };
    uniforms.uGlowR = { value: extra.glowR || 0.001 };
    uniforms.uBright = { value: extra.bright || 1 };
    return new THREE.ShaderMaterial({
        uniforms,
        side: THREE.DoubleSide,
        vertexShader: /* glsl */`
            uniform float uTime, uPhase, uBeat, uAmp, uL, uGlowR;
            uniform vec3 uCen, uExt, uGlowPos;
            varying vec3 vW; varying vec3 vN; varying vec2 vUv; varying float vGlow;
            void main(){
              vec3 p = position;
              vec3 n = (position - uCen) / uExt;
              ${motion}
              vUv = uv;
              vGlow = smoothstep(uGlowR, 0.0, distance(position, uGlowPos));
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix) * normal);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform sampler2D tDiff, tNorm, tOrm;
            uniform vec3 uLurePos; uniform float uLureK, uBright;
            varying vec3 vW; varying vec3 vN; varying vec2 vUv; varying float vGlow;
            vec3 perturb(vec3 p, vec3 n, vec2 uv, vec3 mapN){
              vec3 dp1 = dFdx(p), dp2 = dFdy(p); vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
              vec3 dp2perp = cross(dp2, n), dp1perp = cross(n, dp1);
              vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
              vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
              float det = max(dot(T, T), dot(B, B));
              float sc = det == 0.0 ? 0.0 : inversesqrt(det);
              return normalize(T * sc * mapN.x + B * sc * mapN.y + n * mapN.z);
            }
            void main(){
              vec3 n = normalize(vN);
              if (!gl_FrontFacing) n = -n;
              vec3 V = normalize(cameraPosition - vW);
              vec3 albedo = texture2D(tDiff, vUv).rgb * uBright;
              vec3 orm = texture2D(tOrm, vUv).rgb;
              n = perturb(vW, n, vUv, texture2D(tNorm, vUv).xyz * 2.0 - 1.0);
              float ao = mix(1.0, orm.r, 0.85), rough = clamp(orm.g, 0.15, 1.0);
              float sun = sunAt(vW.y);
              vec3 c = shadeWater(albedo, n, vW) * ao;
              c += albedo * mix(vec3(0.01, 0.02, 0.03), vec3(0.08, 0.13, 0.17), n.y * 0.5 + 0.5) * sun * ao;
              vec3 Ls = normalize(vec3(0.25, 1.0, 0.35));
              float shin = mix(90.0, 12.0, rough);
              c += vec3(0.75, 0.9, 1.0) * pow(max(dot(n, normalize(Ls + V)), 0.0), shin) * (1.0 - rough) * sun * 0.5 * ao;
              c += lampLight(vW, n) * pow(max(dot(n, normalize(-uLampDir + V)), 0.0), shin) * (1.0 - rough) * 1.3;
              // a glowing lure lights the animal that dangles it
              if (uLureK > 0.0) {
                vec3 Ld = uLurePos - vW; float d = length(Ld); Ld /= max(d, 1e-3);
                float fall = 4.5 / (1.0 + d * d * 0.45);
                c += albedo * vec3(0.45, 1.0, 0.85) * (max(dot(n, Ld), 0.0) * 0.85 + 0.15) * fall * 2.2 * uLureK;
                c += vec3(0.5, 1.0, 0.9) * pow(max(dot(reflect(-Ld, n), V), 0.0), 24.0) * fall * 0.4 * uLureK;
              }
              c += vec3(0.4, 1.0, 0.85) * vGlow * 1.6;
              c += vec3(0.5, 0.75, 0.95) * pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.1 * sun;
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
}

// The procedural stand-in's size in its own frame, so the model can take its place exactly.
function localBox(obj) {
    const pos = obj.position.clone(), rot = obj.rotation.clone(), sc = obj.scale.clone(), vis = obj.visible;
    const parent = obj.parent;
    if (parent) parent.remove(obj);
    obj.position.set(0, 0, 0); obj.rotation.set(0, 0, 0); obj.scale.set(1, 1, 1); obj.visible = true;
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3();
    obj.traverse((o) => { if (o.isMesh && o.geometry) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } });
    obj.position.copy(pos); obj.rotation.copy(rot); obj.scale.copy(sc); obj.visible = vis;
    if (parent) parent.add(obj);
    obj.updateMatrixWorld(true);
    return box;
}

// Fit a model's geometry to a target box: uniform scale so its extent along `axis` matches,
// centred on the target. Returns the geometry plus its centre and half-extents.
function fitGeometry(raw, target, axis, mult = 1, yShift = 0) {
    const g = raw.clone();
    const bb = g.boundingBox;
    const k = ((target.max[axis] - target.min[axis]) / (bb.max[axis] - bb.min[axis])) * mult;
    const tc = target.getCenter(new THREE.Vector3());
    g.translate(-(bb.max.x + bb.min.x) / 2, -(bb.max.y + bb.min.y) / 2, -(bb.max.z + bb.min.z) / 2);
    g.scale(k, k, k);
    g.translate(tc.x, tc.y + yShift, tc.z);
    g.computeBoundingBox(); g.computeBoundingSphere();
    const cen = g.boundingBox.getCenter(new THREE.Vector3());
    const ext = g.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    return { g, cen, ext, k };
}

function hideRef(obj) {
    let ref = null;
    obj.traverse((o) => { if (!ref && o.material && o.material.uniforms && o.material.uniforms.uHide) ref = o.material.uniforms.uHide; });
    return ref;
}

// Swap a single-mesh creature's geometry and material (it keeps its uniforms, so its update still drives it).
function swapMesh(mesh, url, motion, axis, mult = 1, bright = 1) {
    return fetchModel(url).then(({ g: raw, tex }) => {
        const { g, cen, ext } = fitGeometry(raw, localBox(mesh), axis, mult);
        const hide = hideRef(mesh);
        const uniforms = mesh.material.uniforms;
        if (hide) uniforms.uHide = hide;
        const old = mesh.geometry;
        mesh.geometry = g;
        mesh.material = creatureModelMaterial(uniforms, tex, motion, { cen, ext, bright });
        mesh.frustumCulled = false;
        old.dispose();
    });
}

// Put a model inside a creature built from several parts, hiding those parts.
function addModelTo(group, U, url, motion, axis, mult = 1, opts = {}) {
    return fetchModel(url).then(({ g: raw, tex }) => {
        const box = localBox(group);
        const { g, cen, ext } = fitGeometry(raw, box, axis, mult, opts.yShift || 0);
        const hide = hideRef(group);
        const uniforms = { ...U };
        if (hide) uniforms.uHide = hide;
        const extra = { cen, ext, bright: opts.bright || 1 };
        if (opts.lure) Object.assign(extra, opts.lure(g, cen, ext));
        const mesh = new THREE.Mesh(g, creatureModelMaterial(uniforms, tex, motion, extra));
        mesh.frustumCulled = false;
        group.children.forEach((c) => { if (!(opts.keep && opts.keep(c))) c.visible = false; });
        group.add(mesh);
        group.userData.model = mesh;
        if (opts.after) opts.after(mesh, g, cen, ext, extra);
    });
}

let MODEL_DIR = 'models/';
let LEVIATHAN_STEPS = 72;
// Models that replace animals near the surface load behind the loader; deeper ones load afterwards.
const MODEL_JOBS = [];
export function modelCreatures(stage) { return MODEL_JOBS.filter((j) => j.stage === stage).map((j) => j.creature); }
export function loadModels(stage) {
    return Promise.all(MODEL_JOBS.filter((j) => j.stage === stage).map((j) => j.run().then(() => j.creature).catch((err) => {
        console.warn('model unavailable, keeping the built-in ' + j.creature.species, err);
        return null;
    })));
}

/* ----- shark behaviour: wander, cruise, burst, bank into turns ----- */
const SHARK_TRAITS = {
    white: { cruise: 2.6, burst: 8.5, turn: 0.42, beat: 0.36, amp: 0.23 },
    hammer: { cruise: 2.8, burst: 6.0, turn: 0.55, beat: 0.55, amp: 0.19 },
};
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

class SharkAgent {
    constructor(mesh, kind) {
        this.mesh = mesh;
        this.kind = kind;
        this.tr = SHARK_TRAITS[kind];
        this.pos = mesh.position;
        this.yaw = Math.random() * 6.28;
        this.pitch = 0;
        this.bend = 0;
        this.roll = 0;
        this.speed = this.tr.cruise;
        this.target = new THREE.Vector3();
        this.retarget = 0;
        this.burst = 0;
        this.u = mesh.material.uniforms;
        this.mult = rand(0.8, 1.2);          // individual pace and rhythm
        this.turnMult = rand(0.75, 1.3);
        this.solo = 0;
    }
    steer(dt, extraSpeed = 0) {
        const dx = this.target.x - this.pos.x, dy = this.target.y - this.pos.y, dz = this.target.z - this.pos.z;
        const want = Math.atan2(dx, dz);
        const diff = wrapAngle(want - this.yaw);
        const maxTurn = this.tr.turn * this.turnMult * (this.burst > 0 ? 1.6 : 1);
        const turnRate = clamp(diff * 0.7, -maxTurn, maxTurn);
        this.yaw += turnRate * dt;
        const horiz = Math.hypot(dx, dz);
        this.pitch += (clamp(Math.atan2(dy, horiz), -0.35, 0.35) - this.pitch) * Math.min(1, dt * 1.5);
        if (this.burst > 0) this.burst -= dt;
        const goal = (this.burst > 0 ? this.tr.burst : this.tr.cruise) * this.mult + extraSpeed;
        this.speed += (goal - this.speed) * Math.min(1, dt * (this.burst > 0 ? 2.5 : 0.8));
        // the body curves into the turn and banks
        this.bend += (-turnRate * 0.55 - this.bend) * Math.min(1, dt * 3);
        this.roll += (-turnRate * 0.45 - this.roll) * Math.min(1, dt * 2);
        const cp = Math.cos(this.pitch);
        this.pos.x += Math.sin(this.yaw) * cp * this.speed * dt;
        this.pos.z += Math.cos(this.yaw) * cp * this.speed * dt;
        this.pos.y += Math.sin(this.pitch) * this.speed * dt;
        this.mesh.rotation.set(-this.pitch, this.yaw, this.roll);
        // tail beat: faster and stronger with speed
        this.u.uBeat.value += Math.PI * 2 * (this.tr.beat * this.mult + this.speed * 0.12) * dt;
        this.u.uAmp.value = this.tr.amp * (0.8 + Math.min(this.speed / this.tr.cruise, 2.5) * 0.22);
        this.u.uBend.value = this.bend;
        // the mouth hangs slightly open, and gapes when it lunges
        this.u.uGape.value += ((this.burst > 0 ? 1 : 0.45) - this.u.uGape.value) * Math.min(1, dt * 3);
        return horiz;
    }
}

// A group of sharks that wander on the open side of the screen within a depth band.
class SharkGroup {
    constructor(U, { kind, species, count, band, scale, school = false, zone = { x: [-10, 28], z: [-34, -6], spawnX: [12, 30], spawnZ: [-48, -34] } }) {
        this.species = species;
        this.zone = zone;
        this.kind = kind;
        this.band = band;
        this.school = school;
        this.object = new THREE.Group();
        this.items = [];
        this.agents = [];
        for (let i = 0; i < count; i++) {
            const m = makeShark(U, kind);
            m.scale.setScalar(scale * rand(0.88, 1.1));
            this.object.add(m);
            this.items.push(m);
            const a = new SharkAgent(m, kind);
            a.slot = new THREE.Vector3(rand(-10, 10), rand(-3, 3), rand(-9, 9));
            a.lane = i;
            a.yOff = count > 1 ? -5.5 + (9 * i) / (count - 1) + rand(-1, 1) : rand(-2.5, 1.5);
            a.yPhase = rand(0, 6.28);
            a.wander = rand(2, 6);
            this.agents.push(a);
        }
        this.object.visible = false;
        this.focus = new THREE.Vector3();
        this.radius = 3.2 * scale;
        this.schoolTarget = new THREE.Vector3();
        this.retarget = 0;
        this.prey = null;
        this.preyTimer = rand(6, 12);
    }
    pickTarget(ctx, out, a) {
        const side = ctx.side ?? 1;
        const [top, bottom] = this.band;
        let z = rand(...this.zone.z);
        // each individual keeps to its own distance band, so they never travel as a clump
        if (a && this.zone.lanes) {
            const [z0, z1] = this.zone.z, n = this.agents.length, w = (z1 - z0) / n;
            z = z0 + w * (a.lane + rand(0.1, 0.9));
        }
        return out.set(side * rand(...this.zone.x), clamp(ctx.camY + rand(-3.5, 2.5), bottom, top), z);
    }
    // a destination well away from where it is now, so each leg is a long, straight-ish cruise
    pickFarTarget(ctx, a) {
        for (let k = 0; k < 6; k++) {
            this.pickTarget(ctx, a.target, a);
            if (Math.abs(a.target.x - a.pos.x) < 14) continue;
            // and not where another shark is already heading
            if (this.agents.every((o) => o === a || o.target.distanceTo(a.target) > 12)) return;
        }
    }
    spawn(ctx) {
        // enter from the murk, already swimming
        this.agents.forEach((a, i) => {
            const side = ctx.side ?? 1;
            if (this.zone.lanes) {
                // staggered entries: different sides, distances and headings
                const dir = i % 2 ? -1 : 1;
                a.pos.set(dir * side * rand(...this.zone.spawnX), clamp(ctx.camY + a.yOff, this.band[1], this.band[0]),
                    this.zone.spawnZ[0] + (this.zone.spawnZ[1] - this.zone.spawnZ[0]) * (i + rand(0, 1)) / this.agents.length);
                a.yaw = Math.atan2(-dir * side, 1) + rand(-0.7, 0.7);
            } else {
                a.pos.set(side * rand(...this.zone.spawnX), clamp(ctx.camY + rand(-4, 3), this.band[1], this.band[0]), rand(...this.zone.spawnZ));
                a.yaw = Math.atan2(-side, 1) + rand(-0.4, 0.4);
            }
            a.retarget = 0;
            if (this.school) a.pos.add(a.slot);
        });
        this.retarget = 0;
    }
    update(t, dt, ctx) {
        const [top, bottom] = this.band;
        // switch on far beyond fog range so nothing visibly pops in
        const near = nearBand(ctx.camY, this.band);
        if (near && !this.active) this.spawn(ctx);
        this.active = near;
        this.object.visible = near;
        if (!near) return;
        if (this.school) {
            this.retarget -= dt;
            if (this.retarget <= 0) { this.pickTarget(ctx, this.schoolTarget); this.retarget = rand(7, 12); }
        }
        let best = Infinity;
        this.agents.forEach((a) => {
            let extra = 0;
            if (this.school) {
                // loose schooling: each slot wanders, and now and then one breaks away to explore
                a.slot.x += (Math.random() - 0.5) * dt * 2.2; a.slot.y += (Math.random() - 0.5) * dt * 0.9; a.slot.z += (Math.random() - 0.5) * dt * 2.2;
                a.slot.x = clamp(a.slot.x, -11, 11); a.slot.y = clamp(a.slot.y, -3, 3); a.slot.z = clamp(a.slot.z, -10, 10);
                if (a.solo > 0) {
                    a.solo -= dt;
                    if (a.pos.distanceTo(a.target) < 3) this.pickTarget(ctx, a.target);
                } else {
                    a.target.copy(this.schoolTarget).add(a.slot);
                    if (Math.random() < dt * 0.08) { a.solo = rand(5, 11); this.pickTarget(ctx, a.target); }
                }
            } else {
                a.retarget -= dt;
                const reached = a.pos.distanceTo(a.target) < 5;
                if (a.retarget <= 0 || reached) { this.pickFarTarget(ctx, a); a.retarget = rand(12, 22); }
                // mid-leg, the route meanders a little so no two legs look alike
                if (this.zone.lanes) {
                    a.wander -= dt;
                    if (a.wander <= 0) { a.target.x += rand(-7, 7); a.target.z += rand(-4, 4); a.wander = rand(3, 7); }
                    // personal space: drift away from any other hammerhead that gets close
                    this.agents.forEach((o) => {
                        if (o === a) return;
                        const dx = a.pos.x - o.pos.x, dz = a.pos.z - o.pos.z, d2 = dx * dx + dz * dz;
                        if (d2 < 100) { a.target.x += dx * dt * 1.5; a.target.z += dz * dt * 1.5; }
                    });
                    a.target.x = clamp(a.target.x, -32, 32);
                    a.target.z = clamp(a.target.z, this.zone.z[0] - 4, this.zone.z[1]);
                }
                // the great white makes runs at the sardine school
                if (this.prey && this.prey.mesh.visible) {
                    this.preyTimer -= dt;
                    if (this.preyTimer <= 0) {
                        a.target.copy(this.prey.center);
                        a.burst = 2.2;
                        a.retarget = 3;
                        this.preyTimer = rand(9, 15);
                    }
                }
            }
            // vertical leash: stay around your depth (within the zone) instead of where you first approached
            const [top, bottom] = this.band;
            const wantY = clamp(ctx.camY, bottom, top) + a.yOff + Math.sin(t * 0.08 + a.yPhase) * 1.8;
            a.target.y = wantY;
            a.pos.y += (wantY - a.pos.y) * Math.min(1, dt * 0.9);
            a.steer(dt, extra);
            // keep them out of your face
            const d = a.pos.distanceTo(ctx.camera.position);
            if (d < 6) { a.target.set(a.pos.x + (a.pos.x >= 0 ? 16 : -16), a.pos.y, a.pos.z - 14); a.retarget = rand(6, 10); }
            if (d < best) { best = d; this.focus.copy(a.pos); }
        });
    }
    get position() { return this.items[0].position; }
}

/* =========================================================
   Sperm whale: dives to ~2,000 m to hunt squid by sonar.
   Huge boxy head, a narrow underslung jaw full of teeth, wrinkled skin
   scarred by squid suckers, and slow vertical fluke strokes.
   ========================================================= */
const SPERM_HALF = 7; // body runs z = -7 (flukes) .. +7 (front of the head)
const SPERM_PROFILE = {
    t:  [0.00, 0.08, 0.2, 0.36, 0.5, 0.6, 0.68, 0.78, 0.88, 0.93, 0.965, 0.985, 0.996, 1.0],
    w:  [0.10, 0.26, 0.62, 0.98, 1.12, 1.14, 1.1, 1.06, 1.02, 0.98, 0.9, 0.76, 0.5, 0.0],
    h:  [0.12, 0.32, 0.78, 1.16, 1.3, 1.36, 1.42, 1.46, 1.44, 1.38, 1.26, 1.08, 0.74, 0.0],
    q:  [0.9, 0.9, 0.88, 0.85, 0.75, 0.6, 0.48, 0.4, 0.36, 0.38, 0.44, 0.55, 0.7, 0.8], // 1 = round, low = boxy
    yc: [0.12, 0.1, 0.05, 0.0, 0.0, 0.05, 0.12, 0.18, 0.2, 0.22, 0.26, 0.3, 0.32, 0.32],
};
function spermSection(t) {
    const b = SPERM_PROFILE;
    return { w: sample(b.w, b.t, t), h: sample(b.h, b.t, t), q: sample(b.q, b.t, t), yc: sample(b.yc, b.t, t) };
}
function spermGeometry() {
    const rings = 110, seg = 36;
    const pos = [], uv = [], tag = [], idx = [];
    const pushTube = (count, fn, tagV) => {
        const base = pos.length / 3;
        for (let i = 0; i <= count; i++) {
            for (let j = 0; j <= seg; j++) {
                const [x, yy, z] = fn(i / count, (j / seg) * Math.PI * 2);
                pos.push(x, yy, z); uv.push(j / seg, i / count); tag.push(tagV);
            }
        }
        for (let i = 0; i < count; i++) for (let j = 0; j < seg; j++) {
            const a = base + i * (seg + 1) + j, b = a + seg + 1;
            idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
    };
    // body + head
    pushTube(rings, (t, a) => {
        const { w, h, q, yc } = spermSection(t);
        const s = Math.sin(a), c = Math.cos(a);
        let x = Math.sign(c) * Math.pow(Math.abs(c), q) * w;
        let yy = yc + Math.sign(s) * Math.pow(Math.abs(s), q) * h * (s < 0 ? 0.92 : 1);
        const z = -SPERM_HALF + 2 * SPERM_HALF * t;
        // low dorsal hump and a row of "knuckles" toward the tail
        if (s > 0.6) {
            yy += 0.32 * Math.exp(-Math.pow((z + 1.4) / 0.9, 2)) * (s - 0.6) / 0.4;
            yy += 0.08 * Math.max(0, Math.sin((z + 2.0) * 5.0)) * smoothstepJS(-1.8, -2.2, z) * smoothstepJS(-5.6, -4.8, z) * (s - 0.6) / 0.4;
        }
        return [x, yy, z];
    }, 0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aTag', new THREE.Float32BufferAttribute(tag, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    const parts = [g.toNonIndexed()];
    const withTag = (geo, v) => { geo = geo.index ? geo.toNonIndexed() : geo; geo.setAttribute('aTag', new THREE.Float32BufferAttribute(new Array(geo.attributes.position.count).fill(v), 1)); if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(geo.attributes.position.count * 2).fill(0), 2)); return geo; };
    // small paddle flippers
    [-1, 1].forEach((sx) => {
        const fl = new THREE.SphereGeometry(1, 16, 10);
        fl.scale(1.0, 0.08, 0.45);
        fl.rotateY(sx * -0.5);
        fl.rotateZ(sx * -0.35);
        fl.translate(sx * 1.45, -0.7, 2.5);
        parts.push(withTag(fl, 3));
    });
    // broad, notched flukes
    const fs = new THREE.Shape();
    fs.moveTo(0, 0);
    fs.bezierCurveTo(0.9, -0.2, 2.2, -0.3, 3.1, -1.3);
    fs.bezierCurveTo(2.2, -1.1, 1.0, -1.05, 0, -0.62);
    fs.bezierCurveTo(-1.0, -1.05, -2.2, -1.1, -3.1, -1.3);
    fs.bezierCurveTo(-2.2, -0.3, -0.9, -0.2, 0, 0);
    let fluke = new THREE.ExtrudeGeometry(fs, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2, curveSegments: 20 });
    fluke.translate(0, 0, -0.05);
    fluke.scale(1.3, 1.3, 1.6);
    fluke.rotateX(Math.PI / 2);           // lie flat; shape y (negative) points back along -z
    fluke.translate(0, 0.1, -SPERM_HALF + 0.35);
    parts.push(withTag(fluke, 3));
    // eyes, small and far back
    [-1, 1].forEach((sx) => {
        const e = new THREE.SphereGeometry(0.07, 12, 8);
        const sec = spermSection(0.66);
        e.translate(sx * sec.w * 0.98, -0.55, 1.95);
        parts.push(withTag(e, 4));
    });
    return mergeGeometries(parts);
}

function makeSpermWhale(U) {
    const mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { ...U, uBeat: { value: 0 }, uAmp: { value: 0.75 }, uJaw: { value: 0 } },
        vertexShader: /* glsl */`
            uniform float uBeat, uAmp, uJaw;
            attribute float aTag;
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal; varying float vTag; varying vec3 vAxis;
            void main(){
              vec3 p = position;
              vAxis = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
              // the jaw (and its teeth) hinges down a little now and then
              if (aTag > 0.5 && aTag < 2.5) { float d = p.z - 1.6; p.y -= d * uJaw * 0.12; }
              // whales swim with vertical strokes: a wave that grows toward the flukes
              float u = (7.0 - position.z) / 14.0;
              float env = pow(clamp(u, 0.0, 1.05), 2.6);
              float wave = uBeat - u * 3.4;
              p.y += sin(wave) * uAmp * env;
              float slope = cos(wave) * uAmp * env * 3.4 / 14.0;
              vec3 nn = normalize(vec3(normal.x, normal.y, normal.z - normal.y * slope));
              vLocal = position; vTag = aTag;
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix) * nn);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            varying vec3 vW; varying vec3 vN; varying vec3 vLocal; varying float vTag; varying vec3 vAxis;
            void main(){
              vec3 n = normalize(vN);
              if (!gl_FrontFacing) n = -n;
              vec3 V = normalize(cameraPosition - vW);
              if (vTag > 3.5) {
                vec3 c = vec3(0.01) + vec3(0.9, 0.95, 1.0) * pow(max(dot(reflect(-uLampDir, n), V), 0.0), 60.0) * (0.3 + uLamp);
                gl_FragColor = vec4(fogWater(c, vW), 1.0);
                return;
              }
              vec3 albedo;
              if (vTag > 1.5 && vTag < 2.5) {
                albedo = vec3(0.88, 0.86, 0.78);                                // teeth
              } else {
                // lighter grey-brown skin, paler underneath, with soft mottling
                float mott = snoise(vLocal * 1.3) * 0.5 + 0.5;
                albedo = mix(vec3(0.36, 0.35, 0.34), vec3(0.46, 0.44, 0.42), mott);
                albedo = mix(albedo, vec3(0.6, 0.58, 0.56), smoothstep(-0.4, -1.1, vLocal.y) * 0.55);
                // corrugated, prune-like skin on the flanks behind the head: a real bump, not a stain
                float corr = smoothstep(1.6, -0.5, vLocal.z) * smoothstep(-6.8, -4.2, vLocal.z) * (1.0 - step(0.5, vTag));
                float ridge = sin(vLocal.z * 26.0 + snoise(vLocal * vec3(1.5, 2.5, 1.5)) * 4.0);
                n = normalize(n + normalize(vAxis) * ridge * 0.22 * corr);
                albedo *= 1.0 - corr * (0.5 - 0.5 * ridge) * 0.12;
                // long, thin pale scratches (squid beaks) and a few sucker rings
                float scr = 1.0 - abs(snoise(vec3(vLocal.z * 0.9 + vLocal.y * 0.4, vLocal.y * 5.0, vLocal.x * 5.0)));
                float scratch = smoothstep(0.975, 0.995, scr) * smoothstep(-1.0, 2.0, vLocal.z);
                albedo = mix(albedo, vec3(0.74, 0.72, 0.69), scratch * 0.65);
                // the S-shaped blowhole, front left of the head
                vec2 bh = vec2(vLocal.x + 0.38 + sin((vLocal.z - 6.3) * 8.0) * 0.04, vLocal.z - 6.3);
                float blow = smoothstep(0.035, 0.012, abs(bh.x)) * smoothstep(0.24, 0.12, abs(bh.y)) * step(1.25, vLocal.y);
                albedo = mix(albedo, vec3(0.05, 0.045, 0.045), blow);
                // a brow fold above the eye
                float brow = smoothstep(0.08, 0.0, abs(length(vec2(abs(vLocal.x) - 1.07, vLocal.y + 0.42) * vec2(1.0, 1.6)) - 0.2)) * smoothstep(1.4, 2.0, vLocal.z) * smoothstep(2.6, 2.0, vLocal.z);
                albedo *= 1.0 - brow * 0.25;
                // round scars from giant squid suckers, all over the head
                vec2 sg = vLocal.zy * 3.2 + vec2(vLocal.x * 2.0, 0.0);
                vec2 cell = fract(sg) - 0.5;
                float rnd = fract(sin(dot(floor(sg), vec2(12.9898, 78.233))) * 43758.5);
                float ring = smoothstep(0.025, 0.0, abs(length(cell) - (0.12 + rnd * 0.18))) * step(0.96, rnd) * smoothstep(1.2, 3.0, vLocal.z);
                albedo = mix(albedo, vec3(0.7, 0.68, 0.65), ring * 0.45);
                // pale lining around the mouth and on the jaw
                if (vTag > 0.5 && vTag < 1.5) albedo = mix(vec3(0.4, 0.38, 0.37), vec3(0.78, 0.76, 0.72), smoothstep(-1.1, -1.22, vLocal.y));
              }
              vec3 c = shadeWater(albedo, n, vW);
              c += lampLight(vW, n) * pow(max(dot(reflect(-uLampDir, n), V), 0.0), 22.0) * 1.1;
              c += vec3(0.35, 0.5, 0.65) * pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.12;
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    const mesh = new THREE.Mesh(spermGeometry(), mat);
    mesh.frustumCulled = false;
    return mesh;
}

class SpermWhale {
    constructor(U) {
        this.species = 'sperm';
        this.object = makeSpermWhale(U);
        this.object.scale.set(1.5, 1.8, 1.5);   // a deep, tall head and body
        this.band = [y(1550), y(2150)];
        this.focus = new THREE.Vector3();
        this.radius = 8;
        this.x = 0;
        this.dir = 1;
        this.jawT = 5;
    }
    update(t, dt, ctx) {
        const near = nearBand(ctx.camY, this.band);
        const side = ctx.side ?? 1;
        // each time you arrive at its depth it cruises past, through your floodlight
        if (near && !this.active) { this.dir = side > 0 ? -1 : 1; this.x = this.dir > 0 ? -34 : 34; }
        this.active = near;
        this.object.visible = near;
        if (!near) return;
        this.x += this.dir * dt * 2.2;
        if (Math.abs(this.x) > 40) this.dir *= -1;
        const u = this.object.material.uniforms;
        u.uBeat.value += dt * Math.PI * 2 * 0.3;
        this.jawT -= dt;
        u.uJaw.value = this.jawT < 0 ? Math.sin(Math.min(1, -this.jawT / 2.5) * Math.PI) : 0;
        if (this.jawT < -2.5) this.jawT = rand(7, 12);
        // a little below eye level and rolled slightly towards you, so the flukes and flippers
        // (which lie flat, like a real whale's) are seen from above instead of edge-on
        const cy = clamp(ctx.camY - 4.5, this.band[1], this.band[0]);
        this.object.position.set(this.x, cy + Math.sin(t * 0.2) * 0.6, -11 + Math.sin(t * 0.13) * 1.5);
        this.object.rotation.set(Math.sin(t * 0.22) * 0.05, this.dir > 0 ? Math.PI / 2 : -Math.PI / 2, this.dir * 0.26 + Math.sin(t * 0.17) * 0.04);
        this.focus.copy(this.object.position);
    }
}

/* =========================================================
   Megalodon: a rigged, animated model ("Megalodon" by CharlieCatling, CC BY 4.0, via Sketchfab).
   Cruises slowly through the dark between the twilight and midnight zones with its own swim
   cycle. Lit by the same water as everything else, with GPU skinning.
   ========================================================= */
function megalodonMaterial(U, hideU, tex, kind) {
    const uniforms = { ...U, tDiff: { value: tex.map || null }, tNorm: { value: tex.normalMap || null }, tRough: { value: tex.roughnessMap || null }, uKind: { value: kind } };
    if (hideU) uniforms.uHide = hideU;
    return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */`
            #include <common>
            #include <skinning_pars_vertex>
            varying vec3 vW; varying vec3 vN; varying vec2 vUv;
            void main(){
              #include <beginnormal_vertex>
              #include <skinbase_vertex>
              #include <skinnormal_vertex>
              #include <begin_vertex>
              #include <skinning_vertex>
              vUv = uv;
              vec4 w = modelMatrix * vec4(transformed, 1.0); vW = w.xyz;
              vN = normalize(mat3(modelMatrix) * objectNormal);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            uniform sampler2D tDiff, tNorm, tRough;
            uniform float uKind;   // 0 skin, 1 teeth, 2 eyes
            varying vec3 vW; varying vec3 vN; varying vec2 vUv;
            vec3 perturb(vec3 p, vec3 n, vec2 uv, vec3 mapN){
              vec3 dp1 = dFdx(p), dp2 = dFdy(p); vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
              vec3 dp2perp = cross(dp2, n), dp1perp = cross(n, dp1);
              vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
              vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
              float det = max(dot(T, T), dot(B, B));
              float sc = det == 0.0 ? 0.0 : inversesqrt(det);
              return normalize(T * sc * mapN.x + B * sc * mapN.y + n * mapN.z);
            }
            void main(){
              vec3 n = normalize(vN);
              if (!gl_FrontFacing) n = -n;
              vec3 V = normalize(cameraPosition - vW);
              vec3 albedo; float rough;
              if (uKind > 1.5) { albedo = vec3(0.01); rough = 0.08; }
              else {
                albedo = texture2D(tDiff, vUv).rgb * 2.4;   // lifted: it lives in the dark
                rough = clamp(texture2D(tRough, vUv).r, 0.15, 1.0);
                n = perturb(vW, n, vUv, texture2D(tNorm, vUv).xyz * 2.0 - 1.0);
              }
              float sun = sunAt(vW.y);
              vec3 c = shadeWater(albedo, n, vW);
              c += albedo * mix(vec3(0.01, 0.02, 0.03), vec3(0.08, 0.13, 0.17), n.y * 0.5 + 0.5) * sun;
              float shin = mix(110.0, 14.0, rough);
              c += vec3(0.75, 0.9, 1.0) * pow(max(dot(n, normalize(normalize(vec3(0.25, 1.0, 0.35)) + V)), 0.0), shin) * (1.0 - rough) * sun * 0.5;
              c += lampLight(vW, n) * pow(max(dot(n, normalize(-uLampDir + V)), 0.0), shin) * (1.0 - rough) * 1.4;
              // a cold rim so its outline reads against the black water
              c += vec3(0.35, 0.6, 0.8) * pow(1.0 - max(dot(n, V), 0.0), 3.0) * (0.12 + uLamp * 0.14);
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
}

class Megalodon {
    constructor(U) {
        this.species = 'megalodon';
        this.U = U;
        this.object = new THREE.Group();
        this.object.visible = false;
        this.band = [y(850), y(1400)];
        this.focus = new THREE.Vector3();
        this.radius = 12;
        this.x = 60; this.dir = -1;
        this.mixer = null;
        this.yaw = -Math.PI / 2;
    }
    load() {
        return new Promise((resolve, reject) => new GLTFLoader().load(MODEL_DIR + 'megalodon.glb', resolve, undefined, reject)).then((gltf) => {
            const root = gltf.scene;
            const LEN = 29;   // a true giant: about three times the great white
            root.updateMatrixWorld(true);
            const box = new THREE.Box3().setFromObject(root, true);
            const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
            const k = LEN / Math.max(size.x, size.z);
            // the model faces -z: turn it to face +z, centre it, scale it
            const pivot = new THREE.Group();
            pivot.rotation.y = Math.PI;
            pivot.scale.setScalar(k);
            root.position.set(-c.x, -c.y, -c.z);
            pivot.add(root);
            this.object.add(pivot);
            root.traverse((o) => {
                if (!o.isMesh) return;
                o.frustumCulled = false;
                const mats = [].concat(o.material).map((m) => megalodonMaterial(this.U, this.hideU, m, m.name === 'teeth' ? 1 : m.name === 'eyes' ? 2 : 0));
                o.material = Array.isArray(o.material) ? mats : mats[0];
            });
            this.mixer = new THREE.AnimationMixer(root);
            const clip = (n) => gltf.animations.find((a) => a.name.endsWith('|' + n));
            // the short swim cycle loops seamlessly (the long one jumps back about 15 degrees at its seam)
            this.swim = this.mixer.clipAction(clip('swim') || gltf.animations[0]);
            this.swim.play();
        });
    }
    update(t, dt, ctx) {
        const near = nearBand(ctx.camY, this.band);
        const side = ctx.side ?? 1;
        // each time you arrive at its depth it comes out of the dark from the open side
        if (near && !this.active) { this.dir = side > 0 ? -1 : 1; this.x = this.dir > 0 ? -70 : 70; this.yaw = this.dir > 0 ? Math.PI / 2 : -Math.PI / 2; }
        this.active = near;
        this.object.visible = near && !!this.mixer;
        if (!near || !this.mixer) return;
        // a slow, heavy cruise; it turns around well out of sight
        this.x += this.dir * dt * 3.2;
        if (Math.abs(this.x) > 75) this.dir *= -1;
        const want = this.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        this.yaw += (want - this.yaw) * Math.min(1, dt * 0.35);
        const cy = clamp(ctx.camY - 0.8, this.band[1], this.band[0]);
        const o = this.object;
        o.position.set(this.x, cy + Math.sin(t * 0.17) * 1.0, -15 + Math.sin(t * 0.09) * 2.0);
        o.rotation.set(0, this.yaw, 0);
        this.swim.timeScale = 0.55;   // a slow, heavy tail beat (~3 s)
        this.mixer.update(dt);
        this.focus.copy(o.position);
    }
}

/* =========================================================
   Build everything
   ========================================================= */
// Bodies used to keep animals from overlapping: [object whose position may be nudged, radius, mass].
// Fish schools, the leviathan and fixed scenery are left out.
export function collisionBodies(c) {
    switch (c.species) {
        case 'greatwhite': case 'hammerhead': return c.items.map((m) => [m, 3.0 * m.scale.x, 3]);
        case 'jelly': case 'atolla': return c.items.map((j) => [j, 2.4 * j.children[0].scale.x, 1]);
        case 'manta': return c.items.map((m) => [m, 4.2, 4]);
        case 'comb': return c.object.children.map((m) => [m, 2.0 * m.scale.x, 1]);
        case 'sperm': return [[c.object, 10.5, 50]];
        case 'squid': return [[c.object, 4.5, 10]];
        case 'angler': return [[c.object, 2.6, 4]];
        case 'dumbo': return [[c.object, 1.8, 2]];
        default: return [];
    }
}

export function buildCreatures(U, { narrow, vents, mobile = false }) {
    const q = narrow ? 0.55 : 1;
    // phones: half-resolution textures (about a quarter of the GPU memory) and a lighter leviathan
    MODEL_DIR = mobile ? 'models/m/' : 'models/';
    LEVIATHAN_STEPS = mobile ? 44 : 72;
    const greatWhite = new SharkGroup(U, { kind: 'white', species: 'greatwhite', count: 1, band: [y(40), y(260)], scale: 1.68 });
    MODEL_JOBS.push({ stage: 'early', creature: greatWhite, run: () => loadSharkModel(greatWhite, MODEL_DIR + 'greatwhite.glb') });
    const sardines = new School({ U, kind: 'sardine', count: Math.round(380 * q), band: [y(20), y(190)], size: 0.42, speed: 1, spread: [7, 2.6, 5], species: 'sardine' });
    sardines.predator = { get object() { return greatWhite.object.visible ? greatWhite.items[0] : { visible: false }; } };
    greatWhite.prey = sardines;
    const hammers = new SharkGroup(U, { kind: 'hammer', species: 'hammerhead', count: narrow ? 2 : 3, band: [y(270), y(560)], scale: 1.0,
        zone: { x: [-30, 30], z: [-46, -12], spawnX: [16, 34], spawnZ: [-56, -34], lanes: true } });
    const mantas = new Mantas(U), sperm = new SpermWhale(U);
    const angler = new Angler(U), squid = new Squid(U), dumbo = new Dumbo(U), megalodon = new Megalodon(U);
    MODEL_JOBS.push(
        { stage: 'early', creature: hammers, run: () => loadSharkModel(hammers, MODEL_DIR + 'hammerhead.glb') },
        { stage: 'early', creature: mantas, run: () => Promise.all(mantas.items.map((m) => swapMesh(m, MODEL_DIR + 'manta.glb', MODEL_MOTION.manta, 'x', 0.95))) },
        { stage: 'late', creature: angler, run: () => addModelTo(angler.object, U, MODEL_DIR + 'anglerfish.glb', MODEL_MOTION.angler, 'z', 1.0, {
            keep: (c) => c === angler.object.userData.rodPivot,
            // the model has its own lure: find its tip, glow it, and hang the light there
            lure: (g, cen, ext) => {
                const pa = g.attributes.position, acc = new THREE.Vector3(); let cnt = 0;
                for (let i = 0; i < pa.count; i++) {
                    const z = (pa.getZ(i) - cen.z) / ext.z, yy = (pa.getY(i) - cen.y) / ext.y;
                    if (z > 0.8 && yy > 0.15) { acc.x += pa.getX(i); acc.y += pa.getY(i); acc.z += pa.getZ(i); cnt++; }
                }
                const glowPos = cnt ? acc.multiplyScalar(1 / cnt) : new THREE.Vector3(cen.x, cen.y + ext.y * 0.5, cen.z + ext.z);
                return { lure: angler.object.userData.lure, glowPos, glowR: ext.z * 0.14 };
            },
            after: (mesh, g, cen, ext, extra) => {
                const u = angler.object.userData;
                u.rodPivot.children.forEach((c) => { c.visible = false; });   // the model's own rod replaces it
                u.bulb.visible = true;
                u.bulb.material.visible = false;
                u.bulb.children.forEach((c) => { c.visible = c === u.glow; });
                u.rodPivot.add(u.bulb);
                u.bulb.position.copy(extra.glowPos).sub(u.rodPivot.position);
            },
        }) },
        { stage: 'late', creature: megalodon, run: () => megalodon.load() },
        { stage: 'late', creature: dumbo, run: () => addModelTo(dumbo.object, U, MODEL_DIR + 'dumbo.glb', MODEL_MOTION.dumbo, 'x', 1.0, { bright: 0.45 }) },
    );
    const list = [
        sardines,
        greatWhite,
        hammers,
        new JellyBloom(U, narrow ? 5 : 9),
        mantas,
        sperm,
        megalodon,
        new Siphonophores(U),
        angler,
        new CombJellies(U),
        new Atollas(U, narrow ? 2 : 3),
        squid,
        new School({ U, kind: 'snail', count: Math.round(22 * q), band: [y(7000), y(8200)], size: 0.75, speed: 0.35, spread: [6, 2.5, 4], species: 'snail' }),
        dumbo,
        new TubeWorms(U, vents, narrow ? 70 : 150),
    ];
    const params = new URLSearchParams(location.search);
    const forced = params.has('leviathan') || params.has('all');
    if (forced || Math.random() < 0.3) list.push(new Leviathan(U));
    return list;
}
