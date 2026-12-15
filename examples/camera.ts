import { MathUtils, type PerspectiveCamera } from 'three';
import { waterHeight, waveStrength } from '../src/waves/diveWaves';
import { diveSites, type DiveWater } from '../src/water/diveWaters';

const { lerp, clamp, smoothstep } = MathUtils;
const [site] = diveSites;
const [x, z] = site.waterlineAt ?? [site.x, site.z];

export function createCameraPath(water: DiveWater, camera: PerspectiveCamera) {
  const floor = 1.1 - water.depth(site.x, site.z);
  const strength = waveStrength(water, x, z);
  const output = document.querySelector('output')!;
  const label = document.querySelector('.depth label')!;
  const slider = document.querySelector<HTMLInputElement>('#level')!;

  return (position: number, time: number, yaw: number, pitch: number) => {
    const rise = clamp(position - 2, 0, 1);
    const dive = clamp(2 - position, 0, 1);
    const descend = clamp(1 - position, 0, 1);
    const nearPier = smoothstep(dive, 0.42, 1);
    const faceUp = smoothstep(dive, 0.25, 1) - smoothstep(descend, 0, 1);
    const offset = rise * 0.6 - dive * 0.62 + descend * (floor + 0.62);
    const swell = waterHeight(x, z, time, strength) * (1 - smoothstep(dive, 0, 0.42));
    camera.position.set(lerp(x, site.x, nearPier), water.surface + offset + swell, lerp(z, site.z, nearPier));
    const heading = lerp(lerp(1.92, 2.38, nearPier), site.heading, descend);
    const tilt = 0.02 + rise * 0.13 + faceUp * 1.18 + descend * 0.08;
    camera.rotation.set(clamp(tilt + pitch, -1.45, 1.5), yaw - heading - Math.PI / 2, 0, 'YXZ');
    camera.fov = 63 + 26 * faceUp - 18 * descend;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const distance = Math.abs(offset).toFixed(Math.abs(offset) < 1 ? 2 : 1) + ' m';
    const name = offset > 0 ? 'Height' : 'Depth';
    if (output.value !== distance || label.textContent !== name) {
      label.textContent = name;
      output.value = distance;
      slider.setAttribute('aria-valuetext', offset === 0 ? 'Waterline' : distance + (offset > 0 ? ' above water' : ' below water'));
    }
  };
}

export function bindLook(canvas: HTMLCanvasElement, redraw: () => void) {
  const look = { yaw: 0, pitch: 0 };
  let pointer: { id: number; x: number; y: number } | undefined;

  function turn(horizontal: number, vertical: number) {
    look.yaw = clamp(look.yaw + horizontal, -1.35, 1.35);
    look.pitch = clamp(look.pitch + vertical, -1.4, 1.4);
    redraw();
  }

  canvas.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  canvas.onlostpointercapture = () => { pointer = undefined; };
  canvas.onpointermove = event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const rate = 1.6 / canvas.clientHeight;
    turn((event.clientX - pointer.x) * rate, (event.clientY - pointer.y) * rate);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  };
  canvas.onkeydown = event => {
    if (event.key === 'Home') document.querySelector<HTMLButtonElement>('#reset')!.click();
    else if (event.key === 'ArrowLeft') turn(0.08, 0);
    else if (event.key === 'ArrowRight') turn(-0.08, 0);
    else if (event.key === 'ArrowUp') turn(0, 0.08);
    else if (event.key === 'ArrowDown') turn(0, -0.08);
    else return;
    event.preventDefault();
  };
  return look;
}
