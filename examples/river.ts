import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { createDiveScene } from '../src/underwater/diveScene';
import { diveSites, loadDiveWater } from '../src/water/diveWaters';
import { bindLook, createCameraPath } from './camera';
import { bridgeFinish } from '../src/environment/bridgeFinish';
import { bridgeSurfacesReady, loadBridgeSurface } from '../src/environment/bridgeMineral';
import { loadPhoto } from '../src/environment/photoTextures';

export async function createRiver(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, redraw: () => void) {
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
  const camera = new THREE.PerspectiveCamera(63, 1, 0.055, 7500);
  const scene = new THREE.Scene();
  const sun = new THREE.Vector3(0.2, 0.6, 0.45).normalize();
  const light = new THREE.DirectionalLight(0xffeace, 2.6);
  light.position.copy(sun);
  const sky = new Sky();
  sky.scale.setScalar(6000);
  sky.renderOrder = 1;
  sky.material.uniforms.sunPosition.value.copy(sun);
  scene.add(sky, light, new THREE.HemisphereLight(0xd8ecff, 0xaba48c, 1.3));
  scene.fog = new THREE.FogExp2(0xc9e3ec, 0.0028);

  const [site] = diveSites;
  const stone = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const [x, z] = site.waterlineAt ?? [site.x, site.z];
  void loadBridgeSurface('limestone');
  void loadBridgeSurface('rock');
  const loadingWater = loadDiveWater(site.water);
  const [water, dive] = await Promise.all([
    loadingWater,
    createDiveScene({
      present: () => false,
      material: (slot, id, levels) => bridgeFinish(stone, slot, id, levels),
      fragments: new Map(),
      revision: () => 0,
    }, { water: loadingWater, x, z }, loadPhoto),
  ]);

  const place = createCameraPath(water, camera);
  dive.place(water, x, z);
  dive.showAir(scene);
  await bridgeSurfacesReady();
  await dive.prepareUnderwater(renderer, camera);
  return {
    look: bindLook(canvas, redraw),
    reset: dive.resetWaterline,
    resize() {
      const { clientWidth: width, clientHeight: height } = canvas;
      const limit = matchMedia('(pointer: coarse)').matches ? 1100 : 1600;
      renderer.setPixelRatio(Math.min(devicePixelRatio, limit / Math.max(width, height)));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
    },
    draw(position: number, time: number, look: { yaw: number; pitch: number }) {
      place(position, time, look.yaw, look.pitch);
      dive.draw(renderer, scene, camera, water, 'scuba', position < 0.5, 1, time, sun);
    },
  };
}
