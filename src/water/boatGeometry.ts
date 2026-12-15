import { surfaceBuffers } from './boatSurfaceGrid';
import { foamPixels } from '../wakes/boatFoam';

export { createSurfaceGrid as waterGrid } from './boatSurfaceGrid';

export function boatGeometry() {
  return {
    ...surfaceBuffers(),
    bubbles: foamPixels(),
  };
}

export type BoatGeometry = ReturnType<typeof boatGeometry>;
