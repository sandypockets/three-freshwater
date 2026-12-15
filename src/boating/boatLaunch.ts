import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { BOATS } from './boat';
import { loadTexture } from '../shared/activityAssets';
import { loadSource } from './boater';
import { buildBoatModel, type BoatModel } from './boatModel';
import { loadHelmHands } from './helmHands';
import { fittedVest } from './runaboutDriver';
import { loadWaves, waveUniforms } from '../waves/diveWaves';
import { waterGrid } from '../water/boatGeometry';
import { createWake } from '../wakes/boatWake';
import { createBoatWater } from '../water/boatWater';
import type { BoatingHost } from './boating';

async function prepareTogether(objects: Promise<void>, passes?: Promise<void>) {
  const results = await Promise.allSettled([objects, passes]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

export function boatLaunch(host: BoatingHost) {
  const models = new Map<number, Promise<BoatModel>>();
  function loadBoat(index: number) {
    const existing = models.get(index);
    if (existing) return existing;
    const spec = BOATS[index], model = buildBoatModel(spec, host.map);
    const task = Promise.all([
      model.ready, loadSource(),
      ...(spec.id === 'runabout' ? [loadHelmHands(), fittedVest()] : []),
    ]).then(async () => {
      const { shadow } = model;
      await prepareTogether(
        host.prepare([model.group]),
        shadow && host.preparePasses([shadow.variants], [shadow.target]),
      );
      return model;
    }).catch(error => {
      models.delete(index);
      model.dispose();
      throw error;
    });
    models.set(index, task);
    return task;
  }

  async function loadSurface() {
    const [data, foam, bottom] = await Promise.all([
      host.geometry(), loadTexture(`${assetRoot}/boats/aerated-water.jpg`),
      loadTexture(`${assetRoot}/textures/riverbed_diff.jpg`), loadWaves(),
    ]);
    const wake = createWake(host.scene, host.overlay, foam, data.bubbles);
    wake.visible = false;
    bottom.colorSpace = THREE.SRGBColorSpace;
    bottom.wrapS = bottom.wrapT = THREE.RepeatWrapping;
    bottom.anisotropy = 4;
    try {
      const maps: THREE.Texture[] = [foam, bottom, wake.bubbles];
      if (waveUniforms.rippleFrames.value) maps.push(waveUniforms.rippleFrames.value);
      await host.prepare([wake.group], maps);
      return { wake, grid: waterGrid(data), bottom };
    } catch (error) {
      wake.dispose();
      bottom.dispose();
      throw error;
    }
  }
  let surface: ReturnType<typeof loadSurface> | undefined;
  let current: ReturnType<typeof createBoatWater> | undefined;
  let warming: Promise<void> | undefined;
  let released = Promise.resolve();
  function release() {
    const previous = current, task = warming;
    current = warming = undefined;
    if (previous && task) {
      previous.stop();
      released = task.then(() => previous.dispose(), () => previous.dispose());
    }
  }
  async function warmWater(valid: () => boolean) {
    surface ??= loadSurface().catch(error => { surface = undefined; throw error; });
    const { wake, grid, bottom } = await surface;
    await released;
    if (!valid()) return;
    if (!current) {
      current = createBoatWater(host.scene, wake, host.overlay, grid, bottom);
      warming = prepareTogether(
        host.prepare([current.sheet, current.spindrift]),
        host.preparePasses(current.passes, current.targets),
      );
    }
    await warming;
    if (valid()) return { wake, water: current! };
  }
  async function prepare(index: number, valid: () => boolean) {
    const [model, surface] = await Promise.all([loadBoat(index), warmWater(valid)]);
    if (surface && valid()) return { model, ...surface };
  }
  return { prepare, release };
}
