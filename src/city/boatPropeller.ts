import * as THREE from 'three';
import type { Boat } from './boat';
import type { BoatMeta } from './boatAsset';

export interface PropellerFrame { hub: THREE.Vector3; axis: THREE.Vector3 }

export function locateBoatPropeller(boat: Boat, meta: BoatMeta | null, frame: PropellerFrame) {
  if (!boat.spec.engine) return;
  const engine = boat.spec.engine, pivot = meta?.parts?.motor?.pivot, shaft = meta?.parts?.prop?.pivot;
  const swivel = pivot?.[0] ?? engine.prop[0], arm = (shaft?.[0] ?? engine.prop[0]) - swivel;
  const cosine = Math.cos(boat.steer), sine = Math.sin(boat.steer);
  boat.point(frame.hub.set(swivel + arm*cosine, shaft?.[2] ?? engine.prop[1], arm*sine), frame.hub);
  frame.axis.set(cosine,0,sine).applyQuaternion(boat.orientation).setY(0).normalize();
  return frame;
}
