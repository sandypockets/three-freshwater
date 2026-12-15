// The boats as they are drawn. Each is authored in Blender and written to
// public/assets/freshwater/boats/<id>.glb.gz with a sidecar <id>.json of its measurements (the waterline, the helmsman's eye
// and hands, the pivots and axes of everything that moves). This file loads them, dresses each material by its name
// (wood with its grain, vinyl, carpet, woven cane, brushed aluminium, glass, the gauges' faces drawn here, the live map
// on the chartplotter, the pleasure-craft licence on the bow) and moves what moves: the wheel, the throttle, the
// outboard and its propeller, the gauges' needles, and the canoe's two paddles stroke by stroke.
//
// Axes: Blender's x forward, y to port, z up become the page's x forward, y up, z to starboard (the physics' axes);
// a point (x, y, z) of the JSON is (x, z, -y) here.
import * as THREE from 'three';
import { loadBoatAsset, fromBlender, type BoatMeta, type BoatPart } from './boatAsset';
import { mirrorStreet } from '../water/surfaces';
import type { Boat, BoatSpec } from './boat';
import { seatBoatCrew } from './boatCrew';
import { cockpitUniforms, cockpitVolume } from './runaboutInterior';
import { wetLineShader, wetLineUniforms } from './runaboutWetLine';
import { finishPontoon } from './pontoonFinish';
import { pontoonShadow } from '../reflections/pontoonShadow';
import { finishRunabout } from './runaboutFinish';
import type { BoatView } from './boatCamera';

export { loadBoatAsset, fromBlender, type BoatMeta, type BoatPart } from './boatAsset';

export type { BoatView } from './boatCamera';

export interface BoatLight { sun: THREE.Vector3; sky: THREE.Color; lamps: number }
export interface BoatModel {
  group: THREE.Group;
  /** The helmsman's (or the stern paddler's) eyes, in the boat's axes. */
  eye: THREE.Vector3;
  /** The hull's outline at the waterline, in the boat's (x, z), for cutting the water out of it. */
  outline: THREE.Vector2[];
  ready: Promise<void>;
  readonly authored: boolean;
  readonly shadow?: ReturnType<typeof pontoonShadow>;
  meta: BoatMeta | null;
  update(boat: Boat, light: BoatLight, view: BoatView, delta: number): void;
  dispose(): void;
}

// ---- Surfaces drawn here: grain, weave and pile, each a picture repeated in metres. ----
const textures = new Map<string, THREE.Texture>();
function canvasTexture(key: string, size: number, metres: number, draw: (g: CanvasRenderingContext2D, size: number) => void, colour = true) {
  let texture = textures.get(key);
  if (texture) return texture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, size);
  texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / metres, 1 / metres);
  texture.anisotropy = 8;
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  textures.set(key, texture);
  return texture;
}
/** A seeded random, so every page draws the same grain. */
function seeded(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
/** Wood along u: long streaks of early and late wood, wandering a little, with the odd darker figure. */
const woodMap = (seed: number) => canvasTexture(`wood${seed}`, 512, .9, (g, n) => {
  const r = seeded(seed);
  g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 150; i++) {
    const y = r() * n, w = .6 + r() * 3.5, shade = 150 + r() * 95, wander = r() * 6, phase = r() * 6;
    g.strokeStyle = `rgba(${shade * .9},${shade * .8},${shade * .68},${.18 + r() * .3})`; g.lineWidth = w;
    g.beginPath();
    for (let x = -8; x <= n + 8; x += 8) g.lineTo(x, y + Math.sin(x / n * Math.PI * 2 * (1 + (i % 3)) + phase) * wander);
    g.stroke();
  }
  // Pores: short dark dashes along the grain.
  for (let i = 0; i < 2600; i++) { const x = r() * n, y = r() * n; g.fillStyle = `rgba(70,45,25,${.05 + r() * .12})`; g.fillRect(x, y, 2 + r() * 6, .7); }
});
const grainBump = (key: string, metres: number, dots: number, size: number, seed: number) => canvasTexture(key, 256, metres, (g, n) => {
  const r = seeded(seed);
  g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < dots; i++) { const v = 90 + r() * 120; g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.arc(r() * n, r() * n, size * (.5 + r()), 0, Math.PI * 2); g.fill(); }
}, false);
/** Woven cane: the open hexagonal pattern of a canoe seat, holes and all (its alpha is the weave). */
const caneMap = () => canvasTexture('cane', 256, .045, (g, n) => {
  g.clearRect(0, 0, n, n);
  g.lineCap = 'round';
  const strand = (x0: number, y0: number, x1: number, y1: number, w: number) => {
    for (const [dx, dy] of [[0, 0], [n, 0], [-n, 0], [0, n], [0, -n]]) {
      g.strokeStyle = '#7a5a2e'; g.lineWidth = w + 3; g.beginPath(); g.moveTo(x0 + dx, y0 + dy); g.lineTo(x1 + dx, y1 + dy); g.stroke();
      g.strokeStyle = '#e8cf95'; g.lineWidth = w; g.beginPath(); g.moveTo(x0 + dx, y0 + dy); g.lineTo(x1 + dx, y1 + dy); g.stroke();
    }
  };
  // Horizontal and vertical pairs, then the two diagonals that make the octagons.
  for (const y of [n * .22, n * .3, n * .72, n * .8]) strand(0, y, n, y, 11);
  for (const x of [n * .22, n * .3, n * .72, n * .8]) strand(x, 0, x, n, 11);
  strand(0, 0, n, n, 13); strand(0, n, n, 0, 13);
});
/** Woven vinyl flooring: a fine basket weave in two tones. */
const weaveMap = () => canvasTexture('weave', 256, .12, (g, n) => {
  const r = seeded(7), step = n / 16;
  g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) {
    const v = (i + j) % 2 ? 200 + r() * 40 : 150 + r() * 40;
    g.fillStyle = `rgb(${v},${v},${v})`;
    if ((i + j) % 2) g.fillRect(i * step + 1, j * step + 2, step - 2, step - 4); else g.fillRect(i * step + 2, j * step + 1, step - 4, step - 2);
  }
});
/** Marine carpet: a dense cut pile, tufts of fibre in rows, mottled by the way the nap lies. */
const carpetMap = () => canvasTexture('carpet', 512, .32, (g, n) => {
  const r = seeded(11);
  g.fillStyle = '#c4c4c4'; g.fillRect(0, 0, n, n);
  // The nap: broad soft patches, lighter where it lies toward the eye.
  for (let i = 0; i < 40; i++) { const x = r() * n, y = r() * n, rad = 30 + r() * 90, v = 175 + r() * 50, grad = g.createRadialGradient(x, y, 0, x, y, rad); grad.addColorStop(0, `rgba(${v},${v},${v},.35)`); grad.addColorStop(1, `rgba(${v},${v},${v},0)`); for (const [dx, dy] of [[0, 0], [n, 0], [-n, 0], [0, n], [0, -n]]) { g.fillStyle = grad; g.save(); g.translate(dx, dy); g.fillRect(x - rad, y - rad, rad * 2, rad * 2); g.restore(); } }
  // Tufts in staggered rows, each a few fibre ends.
  for (let row = 0; row < n; row += 3) for (let col = (row / 3) % 2 * 1.5; col < n; col += 3) {
    const v = 120 + r() * 120;
    g.fillStyle = `rgba(${v},${v},${v},.55)`; g.fillRect(col + r() - .5, row + r() - .5, 1.6, 1.6);
  }
  for (let i = 0; i < 2500; i++) { const v = r() < .5 ? 70 + r() * 40 : 225 + r() * 30; g.fillStyle = `rgba(${v},${v},${v},.4)`; g.fillRect(r() * n, r() * n, 1, 1 + r() * 2); }
});
/** Dust and the dried spots of spray on a windscreen, as how much more of the glass shows. */
const grimeMap = () => canvasTexture('grime', 512, 1.1, (g, n) => {
  const r = seeded(23);
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 900; i++) { const x = r() * n, y = r() * n, rad = .6 + r() ** 3 * 5, v = 30 + r() * 70; g.strokeStyle = `rgba(${v},${v},${v},.8)`; g.lineWidth = .7; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.stroke(); }
  for (let i = 0; i < 4000; i++) { const v = 20 + r() * 50; g.fillStyle = `rgba(${v},${v},${v},.6)`; g.fillRect(r() * n, r() * n, 1, 1); }
  // Wiped arcs, where a cloth went.
  for (let i = 0; i < 8; i++) { const x = r() * n, y = r() * n, rad = 60 + r() * 140; g.strokeStyle = 'rgba(40,40,40,.25)'; g.lineWidth = 10 + r() * 20; g.beginPath(); g.arc(x, y, rad, r() * 6, r() * 6 + 1.2); g.stroke(); }
}, false);
/** Brushed metal: fine streaks along u, as roughness. */
const brushedMap = () => canvasTexture('brushed', 256, .6, (g, n) => {
  const r = seeded(5);
  g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 700; i++) { const v = 100 + r() * 90; g.fillStyle = `rgba(${v},${v},${v},.35)`; g.fillRect(r() * n - 40, r() * n, 30 + r() * 220, .8); }
}, false);
const canvasWeave = () => canvasTexture('canvasweave', 128, .03, (g, n) => {
  g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
  const step = n / 16;
  for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#9a9a9a' : '#6a6a6a'; g.fillRect(0, i * step, n, step * .5); g.fillRect(i * step, 0, step * .5, n); }
}, false);

/** The licence a boat carries on its bow: Ontario's issuing office and a serial, in block letters. */
function licenceTexture(text: string, dark: boolean) {
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d')!;
  canvas.width = 1024; canvas.height = 256;
  g.clearRect(0, 0, 1024, 256);
  g.fillStyle = dark ? '#151719' : '#f4f4f0';
  g.font = '700 190px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 512, 136, 1000);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false; texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return texture;
}
/** A gauge's face: its ring of marks and figures and the word for what it reads. */
function dialTexture(kind: string) {
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d')!, n = 512, c = n / 2;
  canvas.width = canvas.height = n;
  const grad = g.createRadialGradient(c, c * .8, 20, c, c, c);
  grad.addColorStop(0, '#22262b'); grad.addColorStop(1, '#0b0c0e');
  g.fillStyle = grad; g.fillRect(0, 0, n, n);
  const spec: Record<string, { from: number; to: number; major: number; minor: number; label: string; unit: string; scale?: number; red?: number }> = {
    rpm: { from: 0, to: 7, major: 1, minor: .5, label: 'RPM', unit: 'x1000', red: 6 },
    speed: { from: 0, to: 60, major: 10, minor: 5, label: 'KNOTS', unit: '' },
    fuel: { from: 0, to: 1, major: .5, minor: .25, label: 'FUEL', unit: '' },
    temp: { from: 40, to: 120, major: 40, minor: 20, label: '°C', unit: '' },
    trim: { from: 0, to: 1, major: 1, minor: .25, label: 'TRIM', unit: '' },
    volt: { from: 8, to: 16, major: 4, minor: 1, label: 'VOLTS', unit: '' },
  };
  const d = spec[kind] ?? spec.rpm, sweep0 = Math.PI * .75, sweep = Math.PI * 1.5;
  const angle = (v: number) => sweep0 + (v - d.from) / (d.to - d.from) * sweep;
  if (d.red !== undefined) { g.strokeStyle = '#c0302a'; g.lineWidth = 22; g.beginPath(); g.arc(c, c, c * .8, angle(d.red), angle(d.to)); g.stroke(); }
  g.strokeStyle = '#eef0f2'; g.fillStyle = '#eef0f2';
  for (let v = d.from; v <= d.to + 1e-6; v += d.minor) {
    const a = angle(v), major = Math.abs((v - d.from) / d.major - Math.round((v - d.from) / d.major)) < 1e-6, r0 = c * (major ? .7 : .76);
    g.lineWidth = major ? 9 : 5; g.beginPath(); g.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0); g.lineTo(c + Math.cos(a) * c * .86, c + Math.sin(a) * c * .86); g.stroke();
    if (major && kind !== 'fuel' && kind !== 'trim') { g.font = '600 52px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(Math.round(v)), c + Math.cos(a) * c * .54, c + Math.sin(a) * c * .54); }
  }
  if (kind === 'fuel') { g.font = '600 60px "Helvetica Neue", Arial'; g.textAlign = 'center'; g.fillText('E', c + Math.cos(angle(0)) * c * .52, c + Math.sin(angle(0)) * c * .52); g.fillText('F', c + Math.cos(angle(1)) * c * .52, c + Math.sin(angle(1)) * c * .52); }
  g.font = '600 44px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#b9bec4';
  g.fillText(d.label, c, c * 1.38); if (d.unit) { g.font = '500 30px "Helvetica Neue", Arial'; g.fillText(d.unit, c, c * 1.55); }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false; texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return texture;
}

/** What each named material becomes. */
function dress(source: THREE.MeshStandardMaterial, licence: () => THREE.Texture, waterline: THREE.IUniform<number>) {
  const name = source.name.replace(/\.\d+$/, '');
  const m = new THREE.MeshPhysicalMaterial({
    name, color: source.color.clone(), roughness: source.roughness, metalness: source.metalness,
    transparent: source.transparent || source.opacity < 1, opacity: source.opacity, side: source.side,
  });
  m.emissive.copy(source.emissive);
  const gloss = (coat: number, rough: number) => { m.clearcoat = coat; m.clearcoatRoughness = rough; mirrorStreet(m); m.envMapIntensity = 1; };
  if (name === 'gelcoat' || name === 'gelcoat_colour') { gloss(1, .06); m.roughness = Math.max(m.roughness, .28); }
  else if (name === 'paint') { gloss(.6, .18); }
  else if (name === 'motor_cowl') { gloss(1, .08); }
  else if (name.startsWith('wood')) {
    m.map = woodMap(name.length * 13 + name.charCodeAt(5)); m.bumpMap = m.map; m.bumpScale = .00034;
    gloss(.9, .1); m.roughness = Math.max(.35, m.roughness);
    // A varnished wood is a warm, deep colour: the picture's mean is near white, so the authored colour is kept.
    m.color.multiplyScalar(1.12);
  } else if (name === 'cane') {
    m.map = caneMap(); m.alphaTest = .45; m.transparent = false; m.side = THREE.DoubleSide; m.color.set('#ffffff'); m.roughness = .55; gloss(.3, .3);
  } else if (name.startsWith('vinyl')) { m.bumpMap = grainBump('vinyl', .05, 2400, 1.3, 3); m.bumpScale = .00038; m.sheen = .3; m.sheenRoughness = .5; m.roughness = Math.max(.42, m.roughness); mirrorStreet(m); m.envMapIntensity = .5; }
  else if (name === 'carpet') { m.map = carpetMap(); m.bumpMap = m.map; m.bumpScale = .0016; m.roughness = 1; m.sheen = .5; m.sheenColor.copy(m.color); }
  else if (name === 'deck_vinyl') { m.map = weaveMap(); m.bumpMap = m.map; m.bumpScale = .00085; m.roughness = Math.max(.6, m.roughness); }
  else if (name === 'nonskid') { m.bumpMap = grainBump('nonskid', .03, 3000, 1.6, 9); m.bumpScale = .00095; m.roughness = .7; }
  else if (name === 'canvas') { m.bumpMap = canvasWeave(); m.bumpScale = .00055; m.roughness = .9; m.sheen = .4; m.sheenColor.copy(m.color); }
  else if (name === 'glass') {
    // Glass shows as what it reflects: little face-on, most at a glancing angle, and the dust and dried spray on it
    // where the light catches them. Its own tint is a faint green-grey.
    m.transparent = true; m.opacity = Math.min(m.opacity, .1); m.roughness = .03; m.metalness = 0; m.depthWrite = false; m.side = THREE.DoubleSide;
    m.color.lerp(new THREE.Color('#9fb3ad'), .6); mirrorStreet(m); m.envMapIntensity = 1.4; m.specularIntensity = 1;
    const grime = grimeMap();
    m.onBeforeCompile = shader => {
      shader.uniforms.grime = { value: grime };
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D grime;')
        .replace('#include <opaque_fragment>', `
          float facing = abs(dot(normalize(normal), normalize(vViewPosition)));
          float glance = pow(1. - clamp(facing, 0., 1.), 4.);
          float dirt = texture2D(grime, vUvGlass * ${(1 / 1.1).toFixed(4)}).r;
          diffuseColor.a = clamp(diffuseColor.a + glance * .75 + dirt * .22, 0., .92);
          outgoingLight += vec3(dirt * .05);
          #include <opaque_fragment>`)
        .replace('void main() {', 'varying vec2 vUvGlass;\nvoid main() {');
      shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec2 vUvGlass;\nvoid main() {\n  vUvGlass = uv;');
    };
    m.customProgramCacheKey = () => 'boat-glass';
  }
  else if (name === 'chrome' || name === 'stainless' || name === 'brass') { mirrorStreet(m); m.envMapIntensity = 1.2; if (name === 'stainless') { m.roughnessMap = brushedMap(); m.roughness = Math.max(.25, m.roughness); } }
  else if (name === 'aluminium') { m.roughnessMap = brushedMap(); m.roughness = Math.max(.64, m.roughness); m.metalness = Math.max(.75, m.metalness); mirrorStreet(m); }
  else if (name === 'rope') { m.bumpMap = canvasWeave(); m.bumpScale = .0012; m.roughness = .95; }
  else if (name.startsWith('nav_')) { m.emissive.copy(m.color); m.emissiveIntensity = .15; m.transparent = true; m.opacity = .85; m.roughness = .1; }
  else if (name === 'decal_licence') { m.map = licence(); m.transparent = true; m.alphaTest = .4; m.color.set('#ffffff'); m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; m.roughness = .4; }
  else if (name === 'screen') { m.color.set('#000000'); m.roughness = .15; m.emissive.set('#ffffff'); m.emissiveIntensity = .9; }
  if (['gelcoat','gelcoat_colour','paint','aluminium','motor_cowl','motor_dark'].includes(name)) {
    m.onBeforeCompile = shader => {
      shader.uniforms.boatLevel = waterline;
      Object.assign(shader.uniforms,cockpitUniforms,wetLineUniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 hullPoint;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nhullPoint=(modelMatrix*vec4(transformed,1.)).xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 hullPoint; uniform float boatLevel;\n${cockpitVolume}\n${wetLineShader}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          vec3 contact = waterContact(hullPoint,hullPoint.y-boatLevel);
          if (inCockpit(hullPoint,0.)) contact=vec3(0.);
          float wet = max(contact.x,contact.y*.74);
          float gloss = followWater ? .36 : .42;
          roughnessFactor = mix(roughnessFactor,max(.055,roughnessFactor*gloss),wet);
          vec3 tint = followWater ? vec3(.59,.75,.76) : vec3(.75,.84,.82);
          diffuseColor.rgb *= mix(vec3(1.),tint,wet);
          diffuseColor.rgb += vec3(.021,.052,.061)*contact.z;`);
    };
    m.customProgramCacheKey = () => 'boat-wet-finish';
  }
  return m;
}

/** The licence numbers: an issuing office of Ontario and a serial each boat keeps. */
const LICENCE: Record<string, string> = { canoe: '', runabout: '41E 23718', pontoon: '50E 90412' };

export function buildBoatModel(spec: BoatSpec, map?: () => HTMLCanvasElement | null): BoatModel {
  const waterline = { value: 0 };
  const group = new THREE.Group();
  group.name = `boat-${spec.id}`;
  let authored = false, meta: BoatMeta | null = null;
  const eye = new THREE.Vector3(spec.id === 'canoe' ? -1.75 : -.4, spec.id === 'canoe' ? .78 : 1.45, spec.id === 'canoe' ? 0 : .55);
  // The outline at the waterline, from the physics' hull until the model's own has come.
  const outline: THREE.Vector2[] = [];
  const hullOutline = () => {
    outline.length = 0;
    const { hull } = spec, n = 16, edge = (x: number) => { let w = 0; for (let y = hull.half; y > 0; y -= .01) { const b = hull.bottom(x, y); if (Number.isFinite(b) && b < 0) { w = y; break; } } return w; };
    for (let i = 0; i <= n; i++) { const x = hull.fore - (hull.fore - hull.aft) * i / n; outline.push(new THREE.Vector2(x, edge(x))); }
    for (let i = n; i >= 0; i--) { const x = hull.fore - (hull.fore - hull.aft) * i / n; outline.push(new THREE.Vector2(x, -edge(x))); }
  };
  hullOutline();
  const owned: { dispose(): void }[] = [];
  let disposed = false;
  let crew: ReturnType<typeof seatBoatCrew>;
  let shadow: ReturnType<typeof pontoonShadow> | undefined;
  let screen: THREE.CanvasTexture | null = null, screenAt = 0;
  const parts: Record<string, { node: THREE.Object3D; axis: THREE.Vector3; part: BoatPart }> = {};
  const navs: THREE.MeshPhysicalMaterial[] = [];
  const paddles: { node: THREE.Object3D; side: 1 | -1; stern: boolean; length: number; throat: number; grip: number }[] = [];

  const ready = loadBoatAsset(spec.id).then(async asset => {
    if (disposed) return;
    const { scene, meta: info, ao } = asset, model = scene.clone(true);
    meta = info;
    const licence = () => { const t = licenceTexture(LICENCE[spec.id] || '', spec.id === 'pontoon'); owned.push(t); return t; };
    // Each source material is dressed once for meshes that carry the occlusion's UVs, and once for any that do not.
    const dressed = new Map<string, THREE.MeshPhysicalMaterial>(), ids = new Map<THREE.Material, number>();
    model.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const source = mesh.material as THREE.MeshStandardMaterial, shaded = !!ao && !!mesh.geometry.getAttribute('uv1') && !source.name.startsWith('glass') && !source.name.startsWith('nav_') && source.name !== 'screen';
      if (!ids.has(source)) ids.set(source, ids.size);
      const key = `${ids.get(source)}${shaded ? 'o' : ''}`;
      let material = dressed.get(key);
      if (!material) {
        material = dress(source, licence, waterline);
        if (spec.id === 'runabout') finishRunabout(material);
        if (spec.id === 'pontoon') finishPontoon(material,info.tubes);
        if (shaded) { material.aoMap = ao; material.aoMapIntensity = 1; }
        dressed.set(key, material); owned.push(material); if (material.name.startsWith('nav_')) navs.push(material);
      }
      mesh.material = material;
      mesh.castShadow = !material.name.startsWith('glass') && !material.name.startsWith('nav_');
      mesh.receiveShadow = true;
      if (material.name === 'screen') {
        const canvas = map?.();
        if (canvas) { screen = new THREE.CanvasTexture(canvas); screen.flipY = false; screen.colorSpace = THREE.SRGBColorSpace; material.emissiveMap = screen; material.map = screen; owned.push(screen); }
      }
    });
    // The gauges: each face is given the dial of the needle nearest to it.
    const needles = Object.entries(info.parts ?? {}).filter(([name]) => name.startsWith('needle_'));
    model.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || (mesh.material as THREE.Material).name !== 'gauge_face' || !needles.length) return;
      split(mesh, needles.map(([name, part]) => ({ kind: name.slice(7), at: fromBlender(part.pivot) })), owned);
    });
    for (const [name, part] of Object.entries(info.parts ?? {})) {
      const node = model.getObjectByName(name);
      if (node) parts[name] = { node, axis: fromBlender(part.axis).normalize(), part };
    }
    // The propeller turns with the motor: it hangs from it.
    if (parts.motor && parts.prop) { const prop = parts.prop.node; parts.motor.node.attach(prop); }
    for (const [name, stern] of [['paddle_stern', true], ['paddle_bow', false]] as const) {
      const node = model.getObjectByName(name), m = info.parts?.[name];
      if (node) paddles.push({ node, side: stern ? 1 : -1, stern, length: m?.length ?? 1.5, throat: m?.throat ?? .95, grip: m?.grip ?? .03 });
    }
    if (info.eye) fromBlender(info.eye, eye);
    if (info.waterline?.length) { outline.length = 0; for (const [x, y] of info.waterline) outline.push(new THREE.Vector2(x, -y)); }
    crew = seatBoatCrew(group, info);
    await crew?.ready;
    if (disposed) return;
    group.add(model);
    if (spec.id === 'pontoon') {
      shadow = pontoonShadow(group, model);
      owned.push(shadow);
    }
    authored = true;
  });

  // ---- The canoe's paddles: where each blade is at a point of its stroke, in the boat's axes. ----
  const grip = new THREE.Vector3(), throat = new THREE.Vector3(), shaft = new THREE.Vector3(), face = new THREE.Vector3(), basis = new THREE.Matrix4(), side = new THREE.Vector3(), q = new THREE.Quaternion();
  function stroke(paddle: typeof paddles[number], boat: Boat) {
    const s = boat.strokes, phase = paddle.stern ? s.stern : s.bow, z = paddle.side;
    // The paddler: the stern one's seat near the stern, the bow one's forward, each on their own side.
    const seat = paddle.stern ? (meta?.stern_seat ? fromBlender(meta.stern_seat) : new THREE.Vector3(-1.85, .15, 0)) : (meta?.bow_seat ? fromBlender(meta.bow_seat) : new THREE.Vector3(1.55, .15, 0));
    const reach = s.ahead >= 0 ? 1 : -1;
    // The blade's path: in at the front of the stroke, pulled back past the hip, out, and carried forward low and flat.
    let along: number, depth: number, out: number, twist: number, lift: number;
    if (phase < .5) { const t = phase / .5, e = .5 - .5 * Math.cos(Math.PI * t); along = .75 - 1.1 * e; depth = Math.sin(Math.PI * Math.min(1, t * 1.6)) * .42 + .08; out = .1; twist = 0; lift = 0; }
    else if (phase < .62) { const t = (phase - .5) / .12; along = -.35 - .1 * t; depth = .5 * (1 - t); out = .1 + .18 * t * (paddle.stern ? Math.max(0, s.pry * z) : 0); twist = (paddle.stern ? .9 : .4) * t; lift = t * .15; }
    else { const t = (phase - .62) / .38, e = .5 - .5 * Math.cos(Math.PI * t); along = -.45 + 1.2 * e; depth = -.05 - .12 * Math.sin(Math.PI * t); out = .14; twist = 1.4 * (1 - t) + .1; lift = .15 * (1 - t); }
    if (reach < 0) along = -along + .3;
    // A sweep reaches wide.
    if (paddle.stern && Math.abs(s.sweep) > .3) out += .25 * Math.abs(s.sweep) * Math.sin(Math.PI * Math.min(1, phase / .5));
    const gunwale = .2 + (paddle.stern ? .03 : .02);
    throat.set(seat.x + along, gunwale - .22 - depth * .9, z * (.47 + out));
    grip.set(seat.x + along * .55 + .1, gunwale + .62 + lift, z * (.12 + out * .4));
    // At rest: laid across the gunwales in front of the paddler.
    const rest = s.resting;
    if (rest > 0) {
      const gx = seat.x + .45, restGrip = new THREE.Vector3(gx, gunwale + .08, -z * .5), restThroat = new THREE.Vector3(gx - .1, gunwale + .06, z * .55);
      grip.lerp(restGrip, rest); throat.lerp(restThroat, rest); twist = twist * (1 - rest) + Math.PI / 2 * rest;
    }
    shaft.subVectors(throat, grip).normalize();
    // The blade faces aft through the pull, turned by `twist` about the shaft.
    face.set(1, 0, 0).addScaledVector(shaft, -shaft.x).normalize().applyAxisAngle(shaft, twist * z);
    side.crossVectors(shaft, face).normalize();
    // The paddle's own axes: x the blade's face, y up its shaft (from the blade to the grip), z across.
    basis.makeBasis(face, shaft.clone().negate(), side);
    q.setFromRotationMatrix(basis);
    // Its origin is the top of the grip, a little above where the hand holds it.
    paddle.node.position.copy(grip).addScaledVector(shaft, -paddle.grip);
    paddle.node.quaternion.copy(q);
    crew?.paddle(paddle.stern, grip, shaft, side, phase, rest);
  }

  const turn = new THREE.Quaternion();
  return {
    group, ready, eye, outline, get meta() { return meta; },
    get authored() { return authored; },
    get shadow() { return shadow; },
    update(boat, light, view, delta) {
      waterline.value = boat.level;
      group.position.copy(boat.position);
      group.quaternion.copy(boat.orientation);
      if (!authored) return;
      const set = (name: string, angle: number) => { const p = parts[name]; if (p) p.node.quaternion.copy(turn.setFromAxisAngle(p.axis, angle)); };
      // The wheel turns about three times the motor's swing; the lever leans with the throttle.
      const wheelAngle = spec.engine ? boat.steer / spec.engine.lock * 2.4 : 0;
      if (spec.engine) {
        set('helm_wheel', wheelAngle);
        set('throttle', boat.throttle * (parts.throttle?.part.travel ?? .7));
        set('motor', boat.steer);
        if (parts.prop) parts.prop.node.quaternion.copy(turn.setFromAxisAngle(parts.prop.axis, boat.spin));
        for (const [name, p] of Object.entries(parts)) {
          if (!name.startsWith('needle_')) continue;
          const kind = name.slice(7), [lo, hi] = p.part.range ?? [0, 1], zero = p.part.zero ?? -2.3, full = p.part.full ?? 2.3;
          const value = kind === 'rpm' ? boat.rpm : kind === 'speed' ? Math.abs(boat.surge) / .514444 : kind === 'fuel' ? (lo + (hi - lo) * .72) : kind === 'temp' ? lo + (hi - lo) * Math.min(.55, .2 + boat.rpm / 12000) : kind === 'trim' ? lo + (hi - lo) * .25 : (lo + hi) / 2;
          p.node.quaternion.copy(turn.setFromAxisAngle(p.axis, zero + (full - zero) * Math.max(0, Math.min(1, (value - lo) / (hi - lo || 1)))));
        }
      }
      for (const paddle of paddles) stroke(paddle, boat);
      crew?.update(boat, view, delta, wheelAngle);
      if (spec.id === 'runabout' && view === 'helm') crew?.eye(eye);
      for (const nav of navs) nav.emissiveIntensity = .2 + light.lamps * 5;
      screenAt -= delta;
      if (screen && screenAt <= 0 && view === 'helm') { screen.needsUpdate = true; screenAt = .25; }
      void light;
    },
    dispose() { disposed = true; crew?.dispose(); for (const thing of owned) thing.dispose(); group.removeFromParent(); },
  };
}

/** Gives each gauge face of a merged mesh its own dial: triangles go to the nearest needle's pivot. */
function split(mesh: THREE.Mesh, needles: { kind: string; at: THREE.Vector3 }[], owned: { dispose(): void }[]) {
  const geometry = mesh.geometry, position = geometry.getAttribute('position'), index = geometry.index;
  const count = index ? index.count : position.count, groups = new Map<string, number[]>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const at = (i: number) => index ? index.getX(i) : i;
  mesh.updateMatrix();
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, at(i)).applyMatrix4(mesh.matrix); b.fromBufferAttribute(position, at(i + 1)).applyMatrix4(mesh.matrix); c.fromBufferAttribute(position, at(i + 2)).applyMatrix4(mesh.matrix);
    a.add(b).add(c).divideScalar(3);
    let best = needles[0], far = Infinity;
    for (const needle of needles) { const d = a.distanceToSquared(needle.at); if (d < far) { far = d; best = needle; } }
    const list = groups.get(best.kind) ?? []; list.push(at(i), at(i + 1), at(i + 2)); groups.set(best.kind, list);
  }
  const base = mesh.material as THREE.MeshPhysicalMaterial, materials: THREE.Material[] = [], order: number[] = [];
  geometry.clearGroups();
  let start = 0;
  for (const [kind, list] of groups) {
    const material = base.clone(), texture = dialTexture(kind);
    material.map = texture; material.emissiveMap = texture; material.emissive.set('#ffffff'); material.emissiveIntensity = .25; material.color.set('#ffffff');
    owned.push(material, texture);
    geometry.addGroup(start, list.length, materials.length);
    materials.push(material); order.push(...list); start += list.length;
  }
  geometry.setIndex(order);
  mesh.material = materials;
}
