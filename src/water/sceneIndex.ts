import * as THREE from 'three';

export function indexWater(meshes: () => THREE.Mesh[], revision: () => number) {
  const ray = new THREE.Raycaster(), extent = new THREE.Box3();
  ray.ray.direction.set(0, -1, 0);
  let version = -1;
  let surfaces: { mesh: THREE.Mesh; box: THREE.Box3 }[] = [];
  function update() {
    if (version === revision()) return;
    extent.makeEmpty();
    surfaces = meshes().map(mesh => {
      mesh.updateWorldMatrix(true, false);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld).expandByScalar(.01);
      extent.union(box);
      return { mesh, box };
    });
    version = revision();
  }
  function outside({ min, max }: THREE.Box3, x: number, z: number, low: number, high: number) {
    return x < min.x || x > max.x || z < min.z || z > max.z || low > max.y || high < min.y;
  }
  return {
    meshes() { update(); return surfaces.map(s => s.mesh); },
    height(x: number, z: number, top: number, range: number, ice?: number) {
      update();
      if (outside(extent, x, z, top - range, top)) return null;
      ray.ray.origin.set(x, top, z);
      ray.far = range;
      for (const { mesh, box } of surfaces) {
        if (!mesh.visible || outside(box, x, z, top - range, top)) continue;
        const hit = ray.intersectObject(mesh, false)[0];
        if (hit && (ice === undefined || Math.abs(hit.point.y - ice) < .05)) return hit.point.y;
      }
      return null;
    },
  };
}
