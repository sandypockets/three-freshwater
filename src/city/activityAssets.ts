import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { download, jsonAsset, retryAsset } from './download';
import { fetchPacked } from './landmarks';

export function loadModel(url: string) {
  return retryAsset(async attempt => {
    const data = await fetchPacked(url, 1, () => {}, attempt > 0);
    return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
  });
}

export async function loadImage(url: string) {
  return retryAsset(async attempt => {
    const object = URL.createObjectURL(new Blob([await download(url, 30000, undefined, attempt > 0)]));
    try {
      const element = new Image();
      element.src = object;
      await element.decode();
      return element;
    } finally {
      URL.revokeObjectURL(object);
    }
  });
}

export async function loadTexture(url: string) {
  const texture = new THREE.Texture(await loadImage(url));
  texture.needsUpdate = true;
  return texture;
}

async function measurements<T extends { ao?: string }>(folder: string, id: string) {
  const meta = await jsonAsset<T>(folder + id + '.json');
  const ao = meta.ao ? await loadTexture(folder + meta.ao) : null;
  if (ao) {
    ao.flipY = false;
    ao.channel = 1;
    ao.colorSpace = THREE.NoColorSpace;
    ao.anisotropy = 4;
  }
  return { meta, ao };
}

export function activityAssets<T extends { ao?: string }>(folder: string) {
  const load = async (id: string) => {
    const [model, data] = await Promise.all([loadModel(folder + id + '.glb.gz'), measurements<T>(folder, id)]);
    if (!model.scene.getObjectByProperty('isMesh', true)) throw Error('Empty model for ' + id);
    return { scene: model.scene, ...data };
  };
  const files = new Map<string, ReturnType<typeof load>>();
  return (id: string) => {
    let pending = files.get(id);
    if (!pending) {
      pending = load(id).catch(error => { files.delete(id); throw error; });
      files.set(id, pending);
    }
    return pending;
  };
}
