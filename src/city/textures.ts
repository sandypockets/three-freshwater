import * as THREE from 'three';

export interface Surface {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  /** World metres covered by one repeat. */
  size: [number, number];
}
