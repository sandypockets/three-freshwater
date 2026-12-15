import { decodeGrid } from '../shared/gridCompression';
import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { retryAsset } from '../shared/download';
import { fetchPacked } from '../shared/landmarks';
import type { DiveWater } from '../water/diveWaters';

const components = [
  [0.052, -0.92, 0.28, 3.07, 1.2],
  [0.031, -1.44, 0.72, 3.97, 3.5],
  [0.026, -1.81, -0.64, 4.34, 0.6],
  [0.018, -2.57, 0.31, 5.04, 4.3],
  [0.014, 0.65, 2.62, 5.15, 2.9],
  [0.011, -3.93, 1.75, 6.49, 2.1],
].map(([amplitude, kx, kz, omega, phase]) => ({ amplitude, kx, kz, omega, phase }));

function fetchStrength(water: DiveWater, x: number, z: number) {
  let fetch = 0;
  for (const bearing of [-0.58, -0.27, 0.04]) {
    let reach = 0;
    for (const metres of [8, 24, 48, 88, 144, 224]) {
      if (water.depth(x + Math.cos(bearing) * metres, z + Math.sin(bearing) * metres) < 0.3) break;
      reach = metres;
    }
    fetch += Math.sqrt(reach / 224) / 3;
  }
  const exposed = water.id === 'canal' ? 0.59 : water.id === 'deschenes' ? 1.18 : 1;
  return exposed * (0.45 + 0.55 * fetch);
}

const windCell = { water: null as DiveWater | null, x: Infinity, z: Infinity, corners: [0, 0, 0, 0] };
export function waveStrength(water: DiveWater, x: number, z: number) {
  const grid = 24, ix = Math.floor(x / grid), iz = Math.floor(z / grid);
  if (water !== windCell.water || ix !== windCell.x || iz !== windCell.z) {
    windCell.water = water;
    windCell.x = ix;
    windCell.z = iz;
    for (let j = 0; j < 4; j++) {
      const cornerX = (ix + j % 2) * grid;
      const cornerZ = (iz + Math.floor(j / 2)) * grid;
      windCell.corners[j] = fetchStrength(water, cornerX, cornerZ);
    }
  }
  const [a, b, c, d] = windCell.corners;
  const u = THREE.MathUtils.smoothstep(x / grid - ix, 0, 1), v = THREE.MathUtils.smoothstep(z / grid - iz, 0, 1);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, u), THREE.MathUtils.lerp(c, d, u), v);
}

export function waterHeight(x: number, z: number, t: number, strength: number) {
  let h = 0;
  for (const wave of components) h += wave.amplitude * Math.sin(wave.kx * x + wave.kz * z - wave.omega * t + wave.phase);
  return strength * h;
}
const number = (n: number) => n.toFixed(4);
export const wavesGLSL = `
  uniform highp sampler2DArray rippleFrames;
  uniform float waveStrength, diveTime, surfaceDrift;
  vec3 longWave(vec2 p){
    vec3 sum=vec3(0.);
    ${components.map(({ amplitude, kx, kz, omega, phase }) => `{vec2 k=vec2(${number(kx)},${number(kz)});float f=dot(k,p)-diveTime*${number(omega)}+${number(phase)};sum+=${number(amplitude)}*vec3(sin(f),cos(f)*k);}`).join('\n')}
    return waveStrength*sum;
  }
  float grain(vec2 id){
    vec3 q=fract(id.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);
  }
  float windNoise(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(grain(i),grain(i+vec2(1,0)),f.x),mix(grain(i+vec2(0,1)),grain(i+1.),f.x),f.y);
  }
  float gustAt(vec2 p){
    vec2 lane=vec2(-p.x*.97+p.y*.24,p.y*.97+p.x*.24);
    lane-=vec2(surfaceDrift,.023)*diveTime;
    float bend=windNoise(lane*.064)*3.;
    float windCover=windNoise(vec2(lane.x*.085,lane.y*.38+bend))*.76+.24*windNoise(lane*.53);
    float background=.13+.20*min(waveStrength,1.);
    return mix(background,1.,smoothstep(.16,.83,windCover));
  }
  vec4 rippleMip(vec2 uv,float time,float lod){
    float slice=mod(time*10.,64.);
    return mix(textureLod(rippleFrames,vec3(uv,floor(slice)),lod),textureLod(rippleFrames,vec3(uv,mod(floor(slice)+1.,64.)),lod),fract(slice));
  }
  const mat2 windBasis=mat2(-.985,-.173,.173,-.985), crossWind=mat2(-.48,.877,-.877,-.48);
  vec2 windUV(vec2 p){return (windBasis*p+vec2(-surfaceDrift,.025)*diveTime)/3.2;}
  float rippleHeight(vec2 p,float gust){
    return (rippleMip(windUV(p),diveTime,0.).a-.5)*.2*(.39+.74*gust)*sqrt(waveStrength);
  }
  vec2 fineSlope(vec2 p,float footprint,float gust){
    vec2 a=rippleMip(windUV(p),diveTime,log2(max(1.,footprint*30.))).rg-.5;
    vec2 q=crossWind*p+vec2(-surfaceDrift*.69,.053)*diveTime;
    vec2 b=rippleMip(q/.94+vec2(.135,.26),diveTime*1.19+1.9,log2(max(1.,footprint*102.))).rg-.5;
    vec2 c=rippleMip(windBasis*p/.31+vec2(.11,-.19)*diveTime,diveTime*1.83,log2(max(1.,footprint*310.))).rg-.5;
    return sqrt(waveStrength)*(transpose(windBasis)*(a*(.39+.74*gust)+c*(.16+.40*gust))+transpose(crossWind)*b*(.24+.45*gust));
  }
`;
export const waveUniforms = {
  rippleFrames: { value: null as THREE.DataArrayTexture | null },
  waveStrength: { value: 1 },
  surfaceDrift: { value: 0.18 },
};
let pending: Promise<void> | undefined;
export function loadWaves() {
  return pending ??= retryAsset(readSpectrum).catch(error => { pending = undefined; throw error; });
}
async function readSpectrum() {
  const data = await fetchPacked(`${assetRoot}/underwater/ripple-spectrum.bin.gz`, 1800000, () => {}).then(decodeGrid);
  if (data.byteLength !== 96 * 96 * 64 * 4) throw Error('Incomplete ripple spectrum');
  const tex = new THREE.DataArrayTexture(new Uint8Array(data), 96, 96, 64);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  waveUniforms.rippleFrames.value = tex;
}
