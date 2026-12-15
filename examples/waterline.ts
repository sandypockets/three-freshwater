import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { createDiveScene, diveSites, loadDiveWater, waterHeight, waveStrength } from '../src/index';
import { bridgeFinish } from '../src/environment/bridgeFinish';

const status = document.querySelector<HTMLElement>('#status')!;

async function start() {
  const canvas = document.querySelector('canvas')!;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  const camera = new THREE.PerspectiveCamera(63, 1, 0.055, 7500);
  const scene = new THREE.Scene();
  const sun = new THREE.Vector3(0.2, 0.6, 0.45).normalize();
  const light = new THREE.DirectionalLight(0xffeace, 2.6);
  light.position.copy(sun);
  const sky = new Sky();
  sky.scale.setScalar(6000);
  sky.material.uniforms.sunPosition.value.copy(sun);
  scene.add(sky, light, new THREE.HemisphereLight(0xd8ecff, 0xaba48c, 1.3));
  scene.fog = new THREE.FogExp2(0xc9e3ec, 0.0028);

  const [site] = diveSites;
  const [x, z] = site.waterlineAt ?? [site.x, site.z];
  const stone = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const [water, dive] = await Promise.all([
    loadDiveWater(site.water),
    createDiveScene({
      present: () => false,
      material: (slot, id, levels) => bridgeFinish(stone, slot, id, levels),
      fragments: new Map(),
      revision: () => 0,
    }),
  ]);

  let view = 'waterline';
  let time = 6;
  const strength = waveStrength(water, x, z);

  function surfaceY(seconds: number) {
    return water.surface + waterHeight(x, z, seconds, strength);
  }

  function draw() {
    const bed = view === 'bed';
    const up = view === 'up';
    if (bed || up) {
      const offset = bed ? 1.1 - water.depth(site.x, site.z) : -0.62;
      camera.position.set(site.x, water.surface + offset, site.z);
      camera.rotation.set(up ? 1.2 : 0.1, -(up ? 2.38 : site.heading) - Math.PI / 2, 0, 'YXZ');
    } else {
      const surface = view === 'surface';
      camera.position.set(x, surfaceY(time) + (surface ? 0.6 : 0), z);
      camera.rotation.set(surface ? 0.15 : 0.02, -1.92 - Math.PI / 2, 0, 'YXZ');
    }
    camera.fov = up ? 89 : bed ? 45 : 63;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    dive.draw(renderer, scene, camera, water, 'scuba', bed, 1, time, sun);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1600 / Math.max(width, height)));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    draw();
  }

  const buttons = document.querySelectorAll<HTMLButtonElement>('button[data-view]');
  for (const button of buttons) {
    button.onclick = () => {
      view = button.dataset.view!;
      for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
      dive.resetWaterline();
      draw();
    };
  }

  const motion = document.querySelector<HTMLButtonElement>('#motion')!;
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  motion.textContent = paused ? 'Play' : 'Pause';
  motion.onclick = () => {
    paused = !paused;
    motion.textContent = paused ? 'Play' : 'Pause';
  };

  status.hidden = true;
  document.querySelector('footer')!.hidden = false;
  window.addEventListener('resize', resize);
  resize();
  let previous = performance.now();
  renderer.setAnimationLoop(now => {
    if (!paused) {
      time += THREE.MathUtils.clamp((now - previous) / 1000, 0, 0.1);
      draw();
    }
    previous = now;
  });
}

start().catch(error => {
  status.hidden = false;
  status.textContent = 'Could not load the river. Check WebGL 2 support and the asset requests in the console.';
  console.error(error);
});
