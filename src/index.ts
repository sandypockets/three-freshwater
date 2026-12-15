import type { DryBridges } from './city/diveStructures';
import './city/city.css';
import './city/touchControls.css';

export { waterMaterial, shared, patchMask, patchHole, patchHullWater, canalIce, lamplightMaterial, lampPass } from './city/surfaces';
export { loadWaves, waterHeight, waveStrength, waveUniforms, wavesGLSL } from './city/diveWaves';
export { riverHeight, boatWaves } from './city/boatSwell';
export { createPlanarReflection } from './city/diveReflections';
export { createRiverReflection } from './city/boatReflection';
export { createWaterline } from './city/diveWaterline';
export { createDiving, diveRows } from './city/diving';
export { DiveWater, diveSites, loadDiveWater } from './city/diveWaters';
export { diveLight, wetMaterial, waterVolume } from './city/diveMaterials';
export { createBoatWater } from './city/boatWater';
export { boatGeometry, waterGrid } from './city/boatGeometry';
export { createWake } from './city/boatWake';
export { createBoatWaveField } from './city/boatWaveField';
export { createHullDisplacement } from './city/boatDisplacement';
export { createBoatDisturbance } from './city/boatDisturbance';
export { createFoamFlow } from './city/boatFoamFlow';
export { GameKeys } from './city/touchControls';
export { createBoating, type BoatingHost } from './city/boating';
export { Boat, BOATS, type BoatInput, type BoatSpec, type BoatWorld } from './city/boat';
export { boatSamples, createBoatSound } from './city/boatSound';
export { createDiveSound } from './city/diveSound';
export { indexWater } from './city/sceneIndex';
export { mappedWaterLevel, settle, loadIce } from './city/canal';
export { createLocks } from './city/lockage';

export async function createDiveScene(bridges: DryBridges) {
  const scene = await import('./city/diveScene');
  return scene.createDiveScene(bridges);
}

export { writeWater } from './city/terrain';
export { MeshBuilder } from './city/generate';
