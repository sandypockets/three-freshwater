import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRiverReflection, riverUniforms, stableWaterShadows } from '../src/reflections/boatReflection.ts';

const shadowChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
const wetShadows = stableWaterShadows('#include <shadowmap_pars_fragment>');
const directional = wetShadows.slice(wetShadows.indexOf('float getShadow('),wetShadows.indexOf('float getPointShadow('));
assert.match(directional,/vogelDiskSample/);
assert.doesNotMatch(directional,/gl_FragCoord/,'Sun glints must not reveal the screen pixel pattern');
assert.equal(THREE.ShaderChunk.shadowmap_pars_fragment,shadowChunk);

const reflection = createRiverReflection();
const eye = new THREE.PerspectiveCamera(50,16/9,.1,4000);
const scene = new THREE.Scene();
let draws = 0;
const clearColour = new THREE.Color(.1,.2,.3);
let clearAlpha = 1;
const renderer = {
  getRenderTarget: () => null, setRenderTarget() {}, getClearAlpha: () => clearAlpha,
  getClearColor: (colour: THREE.Color) => colour.copy(clearColour),
  setClearColor(colour: THREE.Color | number, alpha: number) { clearColour.set(colour); clearAlpha = alpha; },
  shadowMap: { autoUpdate: true },
  render() {
    assert.equal(clearColour.getHex(),0);
    assert.equal(clearAlpha,0);
    assert.equal(riverUniforms.riverCurrent.value,null);
    assert.equal(riverUniforms.riverPrevious.value,null);
    assert.equal(riverUniforms.riverDepth.value,null);
    draws++;
  },
} as unknown as THREE.WebGLRenderer;

function update(time: number, x: number) {
  eye.position.set(x,3,0);
  eye.lookAt(x+10,0,0);
  eye.updateMatrixWorld();
  reflection.update(renderer,scene,eye,0,time);
}
update(0,0);
assert.ok(clearColour.equals(new THREE.Color(.1,.2,.3)));
assert.equal(clearAlpha,1);
const first = riverUniforms.riverCurrent.value;
assert.ok(first);
const firstDepth = riverUniforms.riverDepth.value;
assert.ok(firstDepth);
assert.equal(firstDepth.image.width,first.image.width);
assert.equal(firstDepth.image.height,first.image.height);
assert.equal(riverUniforms.riverPrevious.value,first);
update(.09,1);
assert.equal(draws,2);
assert.equal(riverUniforms.riverPrevious.value,first);
assert.notEqual(riverUniforms.riverCurrent.value,first);
assert.notEqual(riverUniforms.riverDepth.value,firstDepth);
const marker = new THREE.Vector3(16,1.7,3);
const projected = marker.clone().applyMatrix4(riverUniforms.riverCurrentMatrix.value);
assert.ok(projected.applyMatrix4(riverUniforms.riverInverse.value).distanceTo(marker)<1e-6);
assert.equal(riverUniforms.riverBlend.value,0);
update(.13,1.4);
assert.equal(draws,2);
assert.ok(riverUniforms.riverBlend.value>.4 && riverUniforms.riverBlend.value<.6);
update(.14,30);
assert.equal(draws,3);
assert.equal(riverUniforms.riverPrevious.value,riverUniforms.riverCurrent.value);
assert.ok(riverUniforms.riverPreviousMatrix.value.equals(riverUniforms.riverCurrentMatrix.value));
reflection.dispose();
assert.equal(riverUniforms.riverDepth.value,null);
assert.equal(riverUniforms.riverCurrent.value,null);
console.log('Reflection refresh, blend, camera cut and disposal passed');
