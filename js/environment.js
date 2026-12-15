import * as THREE from 'three';
import { NOISE, CAUSTIC, WATER } from './glsl.js';

export const M_PER_UNIT = 12;
export const FLOOR_Y = -916;

/* ---------- Water colour by depth ---------- */
const STOPS = [
    [0, '#1f8db4'], [60, '#14709a'], [200, '#0b4a76'], [500, '#072f55'], [1000, '#041b38'],
    [2500, '#020f25'], [5000, '#010918'], [8000, '#01060f'], [11000, '#000409'],
].map(([d, c]) => [d, new THREE.Color(c)]);
const tmpC = new THREE.Color();
export function waterColor(depth, out = tmpC) {
    for (let i = 0; i < STOPS.length - 1; i++) {
        const [d0, c0] = STOPS[i];
        const [d1, c1] = STOPS[i + 1];
        if (depth <= d1) return out.copy(c0).lerp(c1, Math.max(0, (depth - d0) / (d1 - d0)));
    }
    return out.copy(STOPS[STOPS.length - 1][1]);
}

/* ---------- Background: gradient dome that follows the camera ---------- */
export function makeBackdrop(U) {
    const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(500, 48, 24),
        new THREE.ShaderMaterial({
            side: THREE.BackSide, depthWrite: false,
            uniforms: { ...U, uSun: { value: 1 } },
            vertexShader: /* glsl */`
                varying vec3 vDir;
                void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`,
            fragmentShader: /* glsl */`
                uniform vec3 uFogColor; uniform float uSun, uTime;
                varying vec3 vDir;
                ${NOISE}
                void main(){
                  float up = vDir.y;
                  vec3 top = uFogColor * (1.0 + 1.6 * uSun) + vec3(0.05, 0.16, 0.2) * uSun;
                  vec3 bottom = uFogColor * 0.28;
                  vec3 c = mix(bottom, uFogColor, smoothstep(-0.9, 0.0, up));
                  c = mix(c, top, smoothstep(0.0, 0.85, up));
                  // soft drifting density in the water column
                  float n = snoise(vec3(vDir * 3.0 + vec3(0.0, uTime * 0.02, 0.0)));
                  c *= 1.0 + n * 0.05;
                  gl_FragColor = vec4(c, 1.0);
                }`,
        }),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = -10;
    return mesh;
}

/* ---------- The surface, seen from below (Snell's window) ---------- */
export function makeSurface(U) {
    const geo = new THREE.PlaneGeometry(600, 600, 1, 1);
    geo.rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        side: THREE.DoubleSide, transparent: true, depthWrite: false,
        uniforms: { ...U },
        vertexShader: /* glsl */`
            varying vec3 vW;
            void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            varying vec3 vW;
            void main(){
              vec3 V = normalize(vW - cameraPosition);
              vec2 p = vW.xz * 0.06;
              float t = uTime * 0.35;
              vec2 g = vec2(snoise(vec3(p, t)), snoise(vec3(p + 17.0, t))) + 0.5 * vec2(snoise(vec3(p * 2.7, t * 1.6)), snoise(vec3(p * 2.7 + 9.0, t * 1.6)));
              vec3 n = normalize(vec3(g.x * 0.35, 1.0, g.y * 0.35));
              float cosA = abs(dot(V, n));
              float window = smoothstep(0.62, 0.78, cosA);          // inside Snell's window: the sky
              vec3 sky = vec3(0.78, 0.95, 1.0);
              vec3 inner = uFogColor * 1.5 + vec3(0.02, 0.08, 0.1);    // total internal reflection: the deep
              vec3 c = mix(inner, sky, window);
              float glint = caustic(vW.xz * 0.05 + g * 0.08, uTime * 0.6);
              c += vec3(0.6, 0.95, 1.0) * glint * (0.35 + window);
              float sunDisk = pow(max(dot(-V, normalize(vec3(-0.25, -1.0, -0.4))), 0.0), 60.0);
              c += vec3(1.0, 0.98, 0.9) * sunDisk * 3.0;
              float f = smoothstep(0.0, 1.0, fogAmount(vW) * 1.25);
              gl_FragColor = vec4(mix(c, uFogColor, f), 1.0 - f);
            }`,
    }));
    mesh.position.y = 4.4;
    mesh.renderOrder = -5;
    return mesh;
}

/* ---------- God rays near the surface ---------- */
export function makeLightShafts(U, count = 14) {
    const group = new THREE.Group();
    const geo = new THREE.PlaneGeometry(1, 1, 1, 1);
    geo.translate(0, -0.5, 0);
    for (let i = 0; i < count; i++) {
        const mat = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
            uniforms: { ...U, uSeed: { value: Math.random() * 100 }, uFade: { value: 1 } },
            vertexShader: /* glsl */`
                varying vec2 vUv; varying vec3 vW;
                void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
            fragmentShader: /* glsl */`
                uniform float uTime, uSeed, uFade;
                varying vec2 vUv; varying vec3 vW;
                void main(){
                  float edge = smoothstep(0.0, 0.5, vUv.x) * smoothstep(1.0, 0.5, vUv.x);
                  float len = pow(vUv.y, 1.6);
                  float flick = 0.55 + 0.45 * sin(uTime * 0.7 + uSeed) * sin(uTime * 0.43 + uSeed * 2.1);
                  float a = edge * edge * len * flick * 0.11 * uFade;
                  gl_FragColor = vec4(vec3(0.7, 0.95, 1.0) * a, 1.0);
                }`,
        });
        const m = new THREE.Mesh(geo, mat);
        const w = 2 + Math.random() * 7;
        m.scale.set(w, 70 + Math.random() * 30, 1);
        m.position.set((Math.random() - 0.5) * 70, 4.4, -8 - Math.random() * 45);
        m.rotation.z = (Math.random() - 0.5) * 0.25 + 0.18;
        m.userData.mat = mat;
        group.add(m);
    }
    group.userData.update = (camera, sun) => {
        group.children.forEach((m) => {
            m.rotation.y = Math.atan2(camera.position.x - m.position.x, camera.position.z - m.position.z);
            m.userData.mat.uniforms.uFade.value = sun;
        });
        group.visible = sun > 0.01;
    };
    return group;
}

/* ---------- Particles that wrap around the camera ---------- */
function wrappingPoints({ count, box, U, vertex, fragment, blending = THREE.AdditiveBlending, extra = {} }) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        pos[i * 3] = Math.random() * box[0];
        pos[i * 3 + 1] = Math.random() * box[1];
        pos[i * 3 + 2] = Math.random() * box[2];
        seed[i] = Math.random();
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const pts = new THREE.Points(g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending,
        uniforms: { ...U, uBox: { value: new THREE.Vector3(...box) }, uPR: { value: Math.min(devicePixelRatio, 2) }, ...extra },
        vertexShader: vertex, fragmentShader: fragment,
    }));
    pts.frustumCulled = false;
    return pts;
}

const WRAP = /* glsl */`
uniform vec3 uBox; uniform float uPR;
vec3 wrapAround(vec3 p){
  vec3 rel = mod(p - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5;
  return cameraPosition + rel;
}`;

// Marine snow: drifting organic flecks, lit by the sun near the top and the floodlight below.
export function makeMarineSnow(U, count) {
    return wrappingPoints({
        count, box: [70, 46, 70], U,
        vertex: /* glsl */`
            ${WATER}
            ${WRAP}
            attribute float aSeed;
            varying float vA;
            void main(){
              vec3 p = position;
              p.y -= uTime * (0.08 + aSeed * 0.12);
              p.x += sin(uTime * 0.2 + aSeed * 40.0) * 0.6;
              p.z += cos(uTime * 0.17 + aSeed * 30.0) * 0.6;
              vec3 w = wrapAround(p);
              vec3 toP = w - cameraPosition;
              float d = length(toP);
              float beam = smoothstep(0.86, 0.985, dot(toP / d, uLampDir)) * uLamp * 3.0 * (40.0 / (d * d + 25.0));
              float sun = sunAt(w.y);
              vA = min(0.16 + sun * 0.45 + beam, 1.1) * (1.0 - fogAmount(w) * 0.85) * smoothstep(1.5, 5.0, d);
              vec4 mv = viewMatrix * vec4(w, 1.0);
              gl_PointSize = min((1.2 + aSeed * 2.2) * uPR * (24.0 / -mv.z), 9.0 * uPR);
              gl_Position = projectionMatrix * mv;
            }`,
        fragment: /* glsl */`
            varying float vA;
            void main(){
              float d = length(gl_PointCoord - 0.5);
              float a = smoothstep(0.5, 0.0, d) * vA;
              gl_FragColor = vec4(vec3(0.85, 0.95, 1.0) * a, 1.0);
            }`,
    });
}

// Bioluminescent plankton: dark until the cursor stirs the water, then it glows in the wake.
export function makePlankton(U, count) {
    const trail = Array.from({ length: 12 }, () => new THREE.Vector4(0, 9999, 0, -100));
    const pts = wrappingPoints({
        count, box: [30, 20, 24], U, extra: { uTrail: { value: trail }, uVis: { value: 0 } },
        vertex: /* glsl */`
            ${WATER}
            ${WRAP}
            uniform vec4 uTrail[12];
            uniform float uVis;
            attribute float aSeed;
            varying float vA; varying float vHue;
            void main(){
              vec3 p = position;
              p.y += sin(uTime * 0.3 + aSeed * 50.0) * 0.4;
              p.x += sin(uTime * 0.13 + aSeed * 20.0) * 0.8;
              vec3 w = wrapAround(p);
              float glow = 0.0;
              for (int i = 0; i < 12; i++){
                vec3 d = w - uTrail[i].xyz;
                float age = uTime - uTrail[i].w;
                glow += exp(-dot(d, d) * 0.22) * exp(-age * 0.8);
              }
              float twinkle = pow(0.5 + 0.5 * sin(uTime * (0.6 + aSeed) + aSeed * 90.0), 18.0) * 0.5;
              vA = (min(glow, 1.3) + twinkle * 0.35) * uVis * (1.0 - fogAmount(w) * 0.6);
              vHue = aSeed;
              vec4 mv = viewMatrix * vec4(w, 1.0);
              gl_PointSize = min((1.6 + aSeed * 2.0 + min(glow, 1.0) * 1.4) * uPR * (22.0 / -mv.z), 7.0 * uPR);
              gl_Position = projectionMatrix * mv;
            }`,
        fragment: /* glsl */`
            varying float vA; varying float vHue;
            void main(){
              float d = length(gl_PointCoord - 0.5);
              float a = smoothstep(0.5, 0.0, d);
              vec3 c = mix(vec3(0.25, 0.85, 1.0), vec3(0.35, 1.0, 0.75), vHue);
              gl_FragColor = vec4(c * a * vA * 1.15, 1.0);
            }`,
    });
    let head = 0;
    pts.userData.stir = (point, t) => {
        trail[head].set(point.x, point.y, point.z, t);
        head = (head + 1) % trail.length;
    };
    return pts;
}

// Bubbles: a steady column near the surface plus bursts where you click.
export function makeBubbles(U, ambient = 260, pool = 160) {
    const count = ambient + pool;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const spawn = new Float32Array(count * 4); // x, y, z, start time (-1 = ambient)
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        seed[i] = Math.random();
        if (i < ambient) {
            spawn[i * 4] = (Math.random() - 0.5) * 60;
            spawn[i * 4 + 1] = -28 - Math.random() * 6;
            spawn[i * 4 + 2] = -Math.random() * 40 + 6;
            spawn[i * 4 + 3] = -1;
        } else {
            spawn[i * 4 + 1] = 99999;
            spawn[i * 4 + 3] = -100;
        }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSpawn', new THREE.BufferAttribute(spawn, 4));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const pts = new THREE.Points(g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { ...U, uPR: { value: Math.min(devicePixelRatio, 2) } },
        vertexShader: /* glsl */`
            ${WATER}
            uniform float uPR;
            attribute vec4 aSpawn; attribute float aSeed;
            varying float vA;
            void main(){
              vec3 w;
              float a = 1.0;
              if (aSpawn.w < 0.0) {
                float rise = mod(uTime * (1.2 + aSeed * 1.6) + aSeed * 40.0, 36.0);
                w = aSpawn.xyz + vec3(sin(uTime * 2.0 + aSeed * 30.0) * 0.25, rise, 0.0);
                a = smoothstep(4.4, 2.5, w.y) * smoothstep(0.0, 3.0, rise);
              } else {
                float age = uTime - aSpawn.w;
                w = aSpawn.xyz + vec3(sin(age * 5.0 + aSeed * 30.0) * 0.12 * age + (aSeed - 0.5) * 0.8,
                                      age * (1.4 + aSeed * 1.4) + age * age * 0.25,
                                      cos(age * 4.0 + aSeed * 20.0) * 0.1 * age + (fract(aSeed * 7.0) - 0.5) * 0.8);
                a = smoothstep(0.0, 0.15, age) * smoothstep(5.0, 2.0, age);
              }
              vA = a * (1.0 - fogAmount(w) * 0.7);
              vec4 mv = viewMatrix * vec4(w, 1.0);
              gl_PointSize = (3.0 + aSeed * 7.0) * uPR * (16.0 / -mv.z);
              gl_Position = projectionMatrix * mv;
            }`,
        fragmentShader: /* glsl */`
            varying float vA;
            void main(){
              vec2 c = gl_PointCoord - 0.5;
              float d = length(c);
              float ring = smoothstep(0.5, 0.4, d) * smoothstep(0.22, 0.42, d);
              float spec = smoothstep(0.14, 0.0, length(c - vec2(-0.16, -0.16)));
              float a = (ring * 0.6 + spec) * vA;
              gl_FragColor = vec4(vec3(0.8, 0.97, 1.0) * a, 1.0);
            }`,
    }));
    pts.frustumCulled = false;
    let next = ambient;
    pts.userData.burst = (point, t, n = 18) => {
        const attr = g.getAttribute('aSpawn');
        for (let k = 0; k < n; k++) {
            const i = next;
            next = next + 1 >= count ? ambient : next + 1;
            attr.setXYZW(i, point.x + (Math.random() - 0.5) * 0.4, point.y + (Math.random() - 0.5) * 0.4, point.z + (Math.random() - 0.5) * 0.4, t + Math.random() * 0.25);
        }
        attr.needsUpdate = true;
    };
    return pts;
}

/* ---------- Hero name: text you can ripple like a water surface ---------- */
export async function makeHeroText(U) {
    try { await document.fonts.load('400 300px "Instrument Serif"'); } catch { /* fallback font */ }
    const cv = document.createElement('canvas');
    cv.width = 2048; cv.height = 560;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let size = 330;
    ctx.font = `400 ${size}px "Instrument Serif", Georgia, serif`;
    while (ctx.measureText('Hansen Yang').width > cv.width * 0.92) { size -= 6; ctx.font = `400 ${size}px "Instrument Serif", Georgia, serif`; }
    ctx.fillText('Hansen Yang', cv.width / 2, cv.height / 2 + size * 0.04);
    const tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 4;
    const ripples = Array.from({ length: 10 }, () => new THREE.Vector4(0, 0, -100, 0));
    const aspect = cv.width / cv.height;
    const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { ...U, uText: { value: tex }, uRipples: { value: ripples }, uScatter: { value: 0 }, uAspect: { value: aspect }, uReveal: { value: 0 } },
        vertexShader: /* glsl */`
            varying vec2 vUv; varying vec3 vW;
            void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            uniform sampler2D uText; uniform vec4 uRipples[10]; uniform float uScatter, uAspect, uReveal, uTime;
            varying vec2 vUv; varying vec3 vW;
            ${NOISE}
            ${CAUSTIC}
            void main(){
              vec2 uv = vUv;
              vec2 off = vec2(0.0);
              float crest = 0.0;
              for (int i = 0; i < 10; i++){
                vec4 r = uRipples[i];
                float age = uTime - r.z;
                if (age < 0.0 || age > 4.0) continue;
                vec2 d = (uv - r.xy) * vec2(uAspect, 1.0);
                float dist = length(d);
                float w = sin(dist * 38.0 - age * 11.0) * exp(-age * 1.3) * exp(-dist * 3.2) * r.w;
                off += normalize(d + 1e-5) / vec2(uAspect, 1.0) * w * 0.018;
                crest += max(w, 0.0);
              }
              float t = uTime * 0.25;
              off += vec2(snoise(vec3(uv * vec2(3.0, 1.2), t)), snoise(vec3(uv * vec2(3.0, 1.2) + 9.0, t))) * (0.0035 + uScatter * 0.05);
              // assemble from the depths: rows of the text settle in
              float settle = smoothstep(0.0, 1.0, uReveal * 1.4 - (1.0 - uv.y) * 0.4);
              off.y += (1.0 - settle) * 0.08 * sin(uv.x * 20.0 + uTime);
              float ab = 0.0008 + length(off) * 0.18;
              float aR = texture2D(uText, uv + off + vec2(ab, 0.0)).a;
              float aG = texture2D(uText, uv + off).a;
              float aB = texture2D(uText, uv + off - vec2(ab, 0.0)).a;
              vec3 base = mix(vec3(0.75, 0.95, 1.0), vec3(1.0), smoothstep(0.2, 0.8, uv.y));
              float caus = caustic(uv * vec2(uAspect, 1.0) * 1.3 + off * 4.0, uTime * 0.5);
              vec3 col = vec3(aR, aG, aB) * (base * 0.9 + caus * 0.9 + crest * 0.8);
              float a = max(max(aR, aG), aB);
              // soft deep-water shadow under the letters for contrast against the bright surface
              float sh = 0.0;
              for (int k = 0; k < 6; k++) { float fk = float(k); sh += texture2D(uText, uv + off + vec2(sin(fk * 1.05) * 0.006, -0.012 + cos(fk * 1.05) * 0.008)).a; }
              sh = sh / 6.0 * 0.55;
              vec3 outCol = mix(vec3(0.0, 0.08, 0.16), col / max(a, 0.001), a);
              float alpha = max(a, sh) * settle * (1.0 - uScatter);
              gl_FragColor = vec4(outCol, alpha);
            }`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(aspect, 1, 1, 1), mat);
    let head = 0;
    mesh.userData = {
        mat,
        aspect,
        ripple(u, v, t, strength = 1) {
            ripples[head].set(u, v, t, strength);
            head = (head + 1) % ripples.length;
        },
    };
    return mesh;
}

/* ---------- Sea floor with hydrothermal vents ---------- */
function hashNoise(x, z) {
    // cheap smooth-ish height field for the floor (runs once at load)
    return Math.sin(x * 0.07 + Math.sin(z * 0.05) * 2.0) * 2.2 + Math.sin(z * 0.11 + x * 0.03) * 1.4
        + Math.sin(x * 0.23 + z * 0.19) * 0.5 + Math.sin(x * 0.53 - z * 0.41) * 0.18;
}
export function floorHeight(x, z) { return FLOOR_Y + hashNoise(x, z); }

export function makeSeaFloor(U, narrow) {
    const group = new THREE.Group();
    const vents = [new THREE.Vector3(-9, 0, -16), new THREE.Vector3(7, 0, -26), new THREE.Vector3(16, 0, -12)];
    vents.forEach((v) => { v.y = floorHeight(v.x, v.z); });
    const ventTops = vents.map((v, i) => v.clone().add(new THREE.Vector3(0, [7, 9.5, 5.5][i], 0)));

    // terrain
    const seg = narrow ? 110 : 170;
    const geo = new THREE.PlaneGeometry(260, 260, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        let h = hashNoise(p.getX(i), p.getZ(i));
        vents.forEach((v) => { const d = Math.hypot(p.getX(i) - v.x, p.getZ(i) - v.z); h += Math.max(0, 3.2 - d * 0.35); });
        p.setY(i, h);
    }
    geo.computeVertexNormals();
    geo.translate(0, FLOOR_Y, 0);
    const ventU = { value: ventTops };
    const floor = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        uniforms: { ...U, uVents: ventU },
        vertexShader: /* glsl */`
            varying vec3 vW; varying vec3 vN;
            void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            uniform vec3 uVents[3];
            varying vec3 vW; varying vec3 vN;
            void main(){
              vec3 n = normalize(vN);
              float grain = snoise(vW * 1.7) * 0.5 + snoise(vW * 6.0) * 0.25;
              vec3 albedo = mix(vec3(0.16, 0.15, 0.14), vec3(0.24, 0.22, 0.2), grain * 0.5 + 0.5);
              // mineral crust near the vents
              float crust = 0.0;
              vec3 heat = vec3(0.0);
              for (int i = 0; i < 3; i++){
                vec3 d = uVents[i] - vW;
                float dist = length(d);
                crust += smoothstep(9.0, 2.0, dist);
                float fl = 0.85 + 0.15 * sin(uTime * 3.0 + float(i) * 2.0);
                heat += vec3(1.0, 0.42, 0.12) * fl * max(dot(n, d / dist), 0.0) * 9.0 / (dist * dist + 6.0);
              }
              albedo = mix(albedo, vec3(0.32, 0.24, 0.16), clamp(crust, 0.0, 1.0) * 0.6);
              vec3 c = shadeWater(albedo, n, vW) + albedo * heat * 2.2;
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    }));
    group.add(floor);

    // chimneys
    const chimneyMat = new THREE.ShaderMaterial({
        uniforms: { ...U, uVents: ventU },
        vertexShader: /* glsl */`
            ${NOISE}
            varying vec3 vW; varying vec3 vN; varying float vH;
            void main(){
              vec3 p = position;
              float bump = snoise(p * 1.6) * 0.18 + snoise(p * 4.0) * 0.06;
              p.xz *= 1.0 + bump;
              vH = uv.y;
              vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: /* glsl */`
            ${WATER}
            ${NOISE}
            varying vec3 vW; varying vec3 vN; varying float vH;
            void main(){
              vec3 n = normalize(vN);
              float g = snoise(vW * 3.0) * 0.5 + 0.5;
              vec3 albedo = mix(vec3(0.05, 0.045, 0.045), vec3(0.13, 0.1, 0.08), g);
              vec3 c = shadeWater(albedo, n, vW);
              // molten glow leaking through cracks near the mouth
              float cracks = smoothstep(0.55, 0.75, snoise(vW * 2.2 + vec3(0.0, uTime * 0.15, 0.0)));
              float lava = smoothstep(0.82, 1.0, vH) * (0.6 + 0.4 * snoise(vec3(vW.xz * 3.0, uTime * 0.8)));
              c += vec3(1.0, 0.35, 0.08) * (lava * 2.4 + cracks * smoothstep(0.3, 1.0, vH) * 0.9);
              c += albedo * vec3(1.0, 0.45, 0.2) * (0.6 + 2.2 * vH * vH);
              gl_FragColor = vec4(fogWater(c, vW), 1.0);
            }`,
    });
    vents.forEach((v, i) => {
        const h = ventTops[i].y - v.y;
        const g = new THREE.CylinderGeometry(0.7, 1.9, h, 16, 18, true);
        g.translate(0, h / 2, 0);
        const m = new THREE.Mesh(g, chimneyMat);
        m.position.copy(v);
        group.add(m);
    });

    // smoke plumes
    const per = narrow ? 160 : 320;
    const n = per * vents.length;
    const sg = new THREE.BufferGeometry();
    const sp = new Float32Array(n * 3);
    const ss = new Float32Array(n);
    const sv = new Float32Array(n);
    for (let i = 0; i < n; i++) { ss[i] = Math.random(); sv[i] = Math.floor(i / per); }
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setAttribute('aSeed', new THREE.BufferAttribute(ss, 1));
    sg.setAttribute('aVent', new THREE.BufferAttribute(sv, 1));
    const smoke = new THREE.Points(sg, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { ...U, uVents: ventU, uPR: { value: Math.min(devicePixelRatio, 2) } },
        vertexShader: /* glsl */`
            ${WATER}
            ${NOISE}
            uniform vec3 uVents[3]; uniform float uPR;
            attribute float aSeed; attribute float aVent;
            varying float vA; varying float vHot;
            void main(){
              vec3 base = aVent < 0.5 ? uVents[0] : (aVent < 1.5 ? uVents[1] : uVents[2]);
              float life = fract(uTime * (0.07 + aSeed * 0.05) + aSeed * 13.0);
              float h = life * 22.0;
              vec3 w = base + vec3(0.0, h, 0.0);
              float spread = 0.3 + h * 0.22;
              w.x += snoise(vec3(aSeed * 40.0, h * 0.15, uTime * 0.2)) * spread + (fract(aSeed * 31.0) - 0.5) * spread;
              w.z += snoise(vec3(aSeed * 70.0, h * 0.15, uTime * 0.2 + 5.0)) * spread + (fract(aSeed * 17.0) - 0.5) * spread;
              vHot = exp(-h * 0.35);
              vA = smoothstep(0.0, 0.05, life) * (1.0 - life) * (1.0 - fogAmount(w) * 0.7);
              vec4 mv = viewMatrix * vec4(w, 1.0);
              gl_PointSize = (10.0 + h * 2.2) * uPR * (12.0 / -mv.z);
              gl_Position = projectionMatrix * mv;
            }`,
        fragmentShader: /* glsl */`
            varying float vA; varying float vHot;
            void main(){
              float d = length(gl_PointCoord - 0.5);
              float a = smoothstep(0.5, 0.0, d) * vA;
              vec3 c = mix(vec3(0.06, 0.07, 0.08), vec3(1.0, 0.45, 0.15), vHot);
              gl_FragColor = vec4(c * a * 0.55, 1.0);
            }`,
    }));
    smoke.frustumCulled = false;
    group.add(smoke);
    group.userData.vents = vents;
    group.userData.ventTops = ventTops;
    return group;
}
