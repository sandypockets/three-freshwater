import * as THREE from 'three';
import { PIER_WASH_SPAN, pierWash } from '../environment/bridgeMineral';
import { screenVertex } from '../underwater/diveMaskFilm';
import { uniformTime } from '../underwater/diveOptics';
import { surfaceWaves, wakeUniforms } from '../water/diveSurface';

export function createPierWash() {
  const span = PIER_WASH_SPAN,
    size = 128,
    cell = span / size;
  const target = () =>
    new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RGFormat,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
  let read = target(),
    write = target(),
    last = -Infinity;
  const uniforms = {
    ...uniformTime,
    ...wakeUniforms,
    oldWet: { value: read.texture },
    oldCentre: { value: new THREE.Vector2() },
    centre: { value: new THREE.Vector2() },
    eyeXZ: { value: new THREE.Vector2() },
    interval: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: screenVertex,
    depthTest: false,
    depthWrite: false,
    fragmentShader: `
      varying vec2 uvScreen;
      uniform sampler2D oldWet;uniform vec2 centre,oldCentre,eyeXZ;uniform float interval;
      ${surfaceWaves}
      void main(){
        vec2 p=centre+(uvScreen-.5)*${span}.;
        float crest=surfaceY(p,distance(p,eyeXZ));
        vec2 oldUV=(p-oldCentre)/${span}.+.5;
        bool known=interval>=0. && all(greaterThan(oldUV,vec2(0.))) && all(lessThan(oldUV,vec2(1.)));
        vec2 old=known ? texture2D(oldWet,oldUV).rg : vec2(crest);
        float splash=clamp((crest-old.x)*.88,0.,.042);
        float drained=old.y-interval*(.019+.015*windNoise(p*1.35));
        gl_FragColor=vec4(crest,max(crest+splash,known?drained:crest),0.,1.);
      }`,
  });
  const camera = new THREE.Camera(),
    scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    hide() {
      pierWash.pierPatch.value.w = 0;
      last = -Infinity;
    },
    update(renderer: THREE.WebGLRenderer, eye: THREE.Vector3, time: number, level: number) {
      if (time - last < 0.045 && Math.hypot(eye.x - uniforms.centre.value.x, eye.z - uniforms.centre.value.y) < 1)
        return;
      uniforms.oldCentre.value.copy(uniforms.centre.value);
      uniforms.centre.value.set(Math.round(eye.x / cell) * cell, Math.round(eye.z / cell) * cell);
      uniforms.eyeXZ.value.set(eye.x, eye.z);
      uniforms.interval.value = time - last > 2 ? -1 : time - last;
      uniforms.oldWet.value = read.texture;
      const previous = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(write);
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(previous);
      }
      [read, write] = [write, read];
      pierWash.pierWaterLevel.value = level;
      pierWash.pierWashMap.value = read.texture;
      pierWash.pierPatch.value.set(uniforms.centre.value.x, uniforms.centre.value.y, 1 / span, 1);
      last = time;
    },
  };
}
