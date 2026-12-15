import * as THREE from 'three';

function uploadInstances(attribute: THREE.InstancedBufferAttribute, count: number) {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

function visibleBatch(scene: THREE.Scene, source: THREE.InstancedMesh, displacement: number) {
  const capacity = source.instanceMatrix.count;
  const mesh = new THREE.InstancedMesh(source.geometry, source.material, capacity);
  mesh.frustumCulled = false;
  mesh.castShadow = source.castShadow;
  mesh.receiveShadow = source.receiveShadow;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);

  source.geometry.computeBoundingSphere();
  const local = source.geometry.boundingSphere!.clone();
  local.radius += displacement;
  const matrix = new THREE.Matrix4();
  const bounds: THREE.Sphere[] = [];
  const indices = new Int32Array(capacity);
  let version = -1;
  let colourVersion: number | undefined;
  let placed = 0;

  return (frustum: THREE.Frustum | null, sameView: boolean) => {
    const changed = version !== source.instanceMatrix.version || placed !== source.count || colourVersion !== source.instanceColor?.version;
    if (sameView && !changed) return;
    if (changed) {
      version = source.instanceMatrix.version;
      placed = source.count;
      colourVersion = source.instanceColor?.version;
      indices.fill(-1);
      for (let i = 0; i < source.count; i++) {
        source.getMatrixAt(i, matrix);
        const sphere = bounds[i] ??= new THREE.Sphere();
        sphere.copy(local).applyMatrix4(matrix);
        sphere.radius += 0.01;
      }
      if (source.instanceColor && !mesh.instanceColor) {
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      }
    }
    let count = 0;
    let dirty = false;
    for (let i = 0; i < source.count; i++) {
      if (frustum && !frustum.intersectsSphere(bounds[i])) continue;
      if (indices[count] !== i) {
        indices[count] = i;
        mesh.instanceMatrix.copyAt(count, source.instanceMatrix, i);
        if (source.instanceColor) mesh.instanceColor!.copyAt(count, source.instanceColor, i);
        dirty = true;
      }
      count++;
    }
    mesh.count = count;
    mesh.visible = count > 0;
    if (dirty) {
      uploadInstances(mesh.instanceMatrix, count);
      if (mesh.instanceColor) uploadInstances(mesh.instanceColor, count);
    }
  };
}

export function createDiveInstances(scene: THREE.Scene) {
  const batches: ReturnType<typeof visibleBatch>[] = [];
  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const lastProjection = new THREE.Matrix4();
  let lastFullPass: boolean | undefined;
  let lastDepth: boolean;
  let lastSystem: THREE.CoordinateSystem;
  scene.onBeforeRender = (renderer, _scene, camera) => {
    const shadows = renderer.shadowMap;
    const renderAll = camera instanceof THREE.ArrayCamera || (shadows.enabled && (shadows.autoUpdate || shadows.needsUpdate));
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const sameView = renderAll === lastFullPass && lastDepth === camera.reversedDepth
      && lastSystem === camera.coordinateSystem && projection.equals(lastProjection);
    if (!renderAll && !sameView) frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
    for (const update of batches) update(renderAll ? null : frustum, sameView);
    lastFullPass = renderAll;
    lastDepth = camera.reversedDepth;
    lastSystem = camera.coordinateSystem;
    lastProjection.copy(projection);
  };
  return (source: THREE.InstancedMesh, displacement = 0) => {
    batches.push(visibleBatch(scene, source, displacement));
  };
}

export type AddDiveInstances = ReturnType<typeof createDiveInstances>;
