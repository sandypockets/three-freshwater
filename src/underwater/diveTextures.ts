import * as THREE from 'three';
import { bedTextures, type DiveTextureLoader } from './diveMaterials';
import { fishSpecimens } from './diveSpecimens';

export type LoadImage = (url: string) => Promise<HTMLImageElement>;

export function sceneTextures(loadImage?: LoadImage) {
  const pending: Promise<void>[] = [];
  const loader = new THREE.TextureLoader();
  const load: DiveTextureLoader = url => {
    if (!loadImage) return loader.load(url);
    const texture = new THREE.Texture();
    pending.push(loadImage(url).then(image => {
      texture.image = image;
      texture.needsUpdate = true;
    }));
    return texture;
  };
  const textures = bedTextures(load);
  const specimens = fishSpecimens(load);
  return { textures, specimens, ready: Promise.all(pending) };
}
