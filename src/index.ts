import type { DryBridges, InitialBridge } from './environment/diveStructures';
import './boating/boating.css';
import './shared/touchControls.css';

export { waterMaterial, shared, patchMask, patchHole, patchHullWater, canalIce, lamplightMaterial, lampPass } from './water/surfaces';
export { loadWaves, waterHeight, waveStrength, waveUniforms, wavesGLSL } from './waves/diveWaves';
export { riverHeight, boatWaves } from './waves/boatSwell';
export { createPlanarReflection } from './reflections/diveReflections';
export { createRiverReflection } from './reflections/boatReflection';
export { createWaterline } from './water/diveWaterline';
export { createDiving, diveRows } from './underwater/diving';
export { DiveWater, diveSites, loadDiveWater } from './water/diveWaters';
export { diveLight, wetMaterial, waterVolume } from './underwater/diveMaterials';
export { createBoatWater } from './water/boatWater';
export { boatGeometry, waterGrid } from './water/boatGeometry';
export { createWake } from './wakes/boatWake';
export { createBoatWaveField } from './wakes/boatWaveField';
export { createHullDisplacement } from './wakes/boatDisplacement';
export { createBoatDisturbance } from './wakes/boatDisturbance';
export { createFoamFlow } from './wakes/boatFoamFlow';
export { GameKeys } from './shared/touchControls';
export { createBoating, type BoatingHost } from './boating/boating';
export { Boat, BOATS, type BoatInput, type BoatSpec, type BoatWorld } from './boating/boat';
export { boatSamples, createBoatSound } from './audio/boatSound';
export { createDiveSound } from './audio/diveSound';
export { indexWater } from './water/sceneIndex';
export { mappedWaterLevel, settle, loadIce } from './environment/canal';
export { createLocks } from './environment/lockage';

export async function createDiveScene(bridges: DryBridges, initial?: InitialBridge) {
  const scene = await import('./underwater/diveScene');
  return scene.createDiveScene(bridges, initial);
}

export { writeWater } from './water/terrain';
export { MeshBuilder } from './shared/generate';
