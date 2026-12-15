// Each photograph's overall colour is neutralised and replaced by a tint, so one photograph can serve
// several colours and per-building vertex colours keep working exactly as with the procedural textures.
import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { loadImage } from '../shared/activityAssets';
import { fetchAsset } from '../shared/download';
import type { Surface } from './textures';

interface Manifest { sets: Record<string, { size: [number, number] }> }
const DIRECTORY = `${assetRoot}/textures`;
let manifest: Promise<Manifest> | undefined;

const photos = new Map<string, Promise<HTMLImageElement>>();
const maps = new Map<string, Promise<THREE.Texture>>();

export function loadPhoto(url: string) {
  if (!photos.has(url)) photos.set(url, loadImage(url).catch(error => {
    photos.delete(url);
    throw error;
  }));
  return photos.get(url)!;
}

function prepare(texture: THREE.Texture, size: [number, number], anisotropy: number, colour: boolean) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / size[0], 1 / size[1]);
  texture.anisotropy = anisotropy;
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

async function detail(name: string, kind: 'nor' | 'rough', size: [number, number], anisotropy: number) {
  const url = `${DIRECTORY}/${name}_${kind}.jpg`, key = url + '/' + anisotropy;
  if (!maps.has(key)) maps.set(key, loadPhoto(url).then(source =>
    prepare(new THREE.Texture(source), size, anisotropy, false)).catch(error => {
      maps.delete(key);
      throw error;
    }));
  return maps.get(key)!;
}

/** Loads one set; `tint` is the average colour the albedo should end up with (near-white by default). */
export async function loadPhotoSurface(name: string, tint: string, anisotropy: number): Promise<Surface> {
  manifest ??= fetchAsset(`${DIRECTORY}/manifest.json`).then(response => {
    if (!response.ok) throw new Error('No photographed textures are installed.');
    return response.json() as Promise<Manifest>;
  });
  const entry = (await manifest).sets[name];
  if (!entry) throw new Error(`No photographed set named ${name}.`);
  const [diffuse, normalMap, roughnessMap] = await Promise.all([
    loadPhoto(`${DIRECTORY}/${name}_diff.jpg`),
    detail(name, 'nor', entry.size, anisotropy),
    detail(name, 'rough', entry.size, anisotropy),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = diffuse.naturalWidth; canvas.height = diffuse.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(diffuse, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data, mean = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) { mean[0] += data[i]; mean[1] += data[i + 1]; mean[2] += data[i + 2]; }
  const target = new THREE.Color(tint).convertLinearToSRGB(), count = data.length / 4;
  const gain = [target.r * 255 / (mean[0] / count), target.g * 255 / (mean[1] / count), target.b * 255 / (mean[2] / count)];
  for (let i = 0; i < data.length; i += 4) { data[i] *= gain[0]; data[i + 1] *= gain[1]; data[i + 2] *= gain[2]; }
  context.putImageData(pixels, 0, 0);
  return {
    map: prepare(new THREE.CanvasTexture(canvas), entry.size, anisotropy, true),
    normalMap, roughnessMap,
    size: entry.size,
  };
}
