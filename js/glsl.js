// Shared GLSL chunks: noise, caustics and the underwater lighting model.
// World units: 1 unit = 12 m of depth (y = -depth / 12).

export const NOISE = /* glsl */`
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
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
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * snoise(p); p *= 2.03; a *= 0.5; } return s; }
`;

// Tileable water caustic (classic iterative pattern).
export const CAUSTIC = /* glsl */`
float caustic(vec2 uv, float t){
  vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
  vec2 i = p;
  float c = 1.0;
  float inten = 0.005;
  for (int n = 0; n < 4; n++){
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 8.0);
}
`;

// Lighting shared by every creature: sun from above that dies off with depth,
// caustics near the surface, the diver's floodlight in the deep, and fog.
export const WATER = /* glsl */`
uniform float uTime;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uLampDir;
uniform float uLamp;
uniform vec4 uBeast; // xyz: position of the leviathan's glowing maw, w: intensity
uniform float uBeastSelf; // 1 on the leviathan itself, so its own glow doesn't wash it out
uniform float uHide;      // 0..1: dissolves a creature into the water as you leave its depth range
${CAUSTIC}
float depthAt(float y){ return max(0.0, -y * 12.0); }
float sunAt(float y){ return exp(-depthAt(y) / 170.0); }
vec3 lampLight(vec3 wp, vec3 n){
  vec3 toP = wp - cameraPosition;
  float d = length(toP);
  vec3 L = toP / max(d, 0.001);
  float cone = smoothstep(0.78, 0.97, dot(L, uLampDir));
  float fill = smoothstep(0.3, 0.9, dot(L, uLampDir)) * 0.3;
  float fall = 130.0 / (d * d + 70.0);
  float lam = max(dot(n, -L), 0.0) * 0.8 + 0.2;
  return vec3(0.75, 0.92, 1.0) * uLamp * (cone + fill) * fall * lam;
}
vec3 shadeWater(vec3 albedo, vec3 n, vec3 wp){
  float sun = sunAt(wp.y);
  vec3 L = normalize(vec3(0.25, 1.0, 0.35));
  float diff = max(dot(n, L), 0.0);
  vec3 amb = uFogColor * 0.75 + vec3(0.012, 0.02, 0.03);
  vec3 c = albedo * (amb + diff * sun * vec3(0.85, 1.0, 1.05) * 1.35);
  float caus = caustic(wp.xz * 0.22 + wp.y * 0.05, uTime * 0.5) * sun * smoothstep(-0.3, 0.9, n.y);
  c += albedo * caus * 1.4;
  c += albedo * lampLight(wp, n);
  if (uBeast.w > 0.0 && uBeastSelf < 0.5) {
    vec3 Lb = uBeast.xyz - wp; float db = length(Lb);
    c += albedo * vec3(0.45, 0.9, 1.0) * uBeast.w * (max(dot(n, Lb / db), 0.0) * 0.8 + 0.2) * 60.0 / (db * db + 40.0);
  }
  return c;
}
vec3 fogWater(vec3 c, vec3 wp){
  float d = length(wp - cameraPosition);
  float f = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  return mix(c, uFogColor, clamp(max(f, uHide), 0.0, 1.0));
}
float fogAmount(vec3 wp){
  float d = length(wp - cameraPosition);
  return clamp(max(1.0 - exp(-uFogDensity * uFogDensity * d * d), uHide), 0.0, 1.0);
}
`;
