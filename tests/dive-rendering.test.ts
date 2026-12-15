import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { bridgeSections } from '../src/environment/bridgeSections.ts';
import { createDiveInstances } from '../src/underwater/diveInstances.ts';

test('each camera sees its own instances with matching colours and complete shadow casters', () => {
  const scene = new THREE.Scene();
  const add = createDiveInstances(scene);
  const source = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
  source.castShadow = true;
  source.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, 5));
  source.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -5));
  source.setMatrixAt(2, new THREE.Matrix4().makeTranslation(0, 0, -15));
  source.setColorAt(0, new THREE.Color(0xff0000));
  source.setColorAt(1, new THREE.Color(0x00ff00));
  source.setColorAt(2, new THREE.Color(0x0000ff));
  add(source);
  const visible = scene.children[0] as THREE.InstancedMesh;
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 30);
  function render(shadows = false) {
    camera.updateMatrixWorld();
    const renderer = { shadowMap: { enabled: shadows, autoUpdate: true } } as THREE.WebGLRenderer;
    scene.onBeforeRender(renderer, scene, camera, source.geometry, source.material, new THREE.Group());
    return Array.from({ length: visible.count }, (_, i) => {
      const matrix = new THREE.Matrix4(), colour = new THREE.Color();
      visible.getMatrixAt(i, matrix);
      visible.getColorAt(i, colour);
      return [matrix.elements[14], colour.getHex()];
    });
  }

  assert.deepEqual(render(), [[-5, 0x00ff00], [-15, 0x0000ff]]);
  const version = visible.instanceMatrix.version;
  render();
  assert.equal(visible.instanceMatrix.version, version);
  source.setColorAt(1, new THREE.Color(0xffffff));
  source.instanceColor!.needsUpdate = true;
  assert.deepEqual(render(), [[-5, 0xffffff], [-15, 0x0000ff]]);
  source.setColorAt(1, new THREE.Color(0x00ff00));
  source.instanceColor!.needsUpdate = true;
  camera.far = 7;
  camera.updateProjectionMatrix();
  assert.deepEqual(render(), [[-5, 0x00ff00]]);
  camera.far = 30;
  camera.updateProjectionMatrix();
  assert.deepEqual(render(), [[-5, 0x00ff00], [-15, 0x0000ff]]);
  camera.rotation.y = Math.PI;
  assert.deepEqual(render(), [[5, 0xff0000]]);
  source.setMatrixAt(2, new THREE.Matrix4().makeTranslation(0, 0, -10));
  source.instanceMatrix.needsUpdate = true;
  assert.deepEqual(render(), [[5, 0xff0000]]);
  camera.rotation.y = 0;
  assert.deepEqual(render(), [[-5, 0x00ff00], [-10, 0x0000ff]]);
  camera.rotation.y = Math.PI / 2;
  assert.deepEqual(render(), []);
  assert.equal(visible.visible, false);
  assert.equal(render(true).length, 3);
  assert.ok(visible.visible && visible.castShadow);
  assert.equal(source.count, 3);
});

test('animation bounds keep swaying plants visible at the edge of the frame', () => {
  const scene = new THREE.Scene();
  const source = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial(), 1);
  source.setMatrixAt(0, new THREE.Matrix4().makeScale(2, 2, 2).setPosition(1.6, 0, -5));
  createDiveInstances(scene)(source, 0.4);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
  scene.onBeforeRender({ shadowMap: {} } as THREE.WebGLRenderer, scene, camera, source.geometry, source.material, new THREE.Group());
  assert.ok(scene.children[0].visible);
});

test('bridge sections share vertex buffers and keep every triangle inside its section bounds', () => {
  const geometry = new THREE.PlaneGeometry(300, 20, 150, 40);
  geometry.computeBoundingBox();
  const sections = bridgeSections(geometry);
  assert.ok(sections.length > 1);
  const triangles = (g: THREE.BufferGeometry) => {
    const ids = g.index!.array;
    const result = [];
    for (let i = 0; i < ids.length; i += 3) result.push(ids[i] + ',' + ids[i + 1] + ',' + ids[i + 2]);
    return result;
  };
  assert.deepEqual(sections.flatMap(triangles).sort(), triangles(geometry).sort());
  const point = new THREE.Vector3();
  for (const part of sections) {
    assert.equal(part.attributes.position, geometry.attributes.position);
    assert.equal(part.attributes.uv, geometry.attributes.uv);
    assert.ok(part.boundingSphere!.radius < 30);
    for (const id of part.index!.array) {
      point.fromBufferAttribute(part.attributes.position, id);
      assert.ok(part.boundingSphere!.distanceToPoint(point) < 1e-6);
    }
  }
});
