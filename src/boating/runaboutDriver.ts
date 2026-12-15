import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { loadModel } from '../shared/activityAssets';
import type { Boat } from './boat';
import { dressHelmsman } from './helmClothing';
import { shadeHelmContact } from './helmHands';
import type { Boater, Grip, SeatPose } from './boater';

const clamp = THREE.MathUtils.clamp;
let vest: Promise<THREE.Group> | undefined;

export function fittedVest() {
  vest ??= loadModel(`${assetRoot}/boats/runabout-vest.glb`).then(asset => {
    asset.scene.name = 'Coastal flotation vest';
    asset.scene.traverse(object => {
      if (object instanceof THREE.Mesh) object.castShadow = object.receiveShadow = true;
    });
    return asset.scene;
  }).catch(error => { vest = undefined; throw error; });
  return vest;
}

export const helmOutfit = {
  shirt: '#81949a', trousers: '#39444a', cap: '#273d49', belt: '#362f29', shoe: '#aa9e89',
};

function steeringGrip(rotation: number, rising: boolean, motion: number) {
  const travel = Math.abs(rotation), stroke = .42, cycle = stroke * 2;
  const start = .32 + (rising ? 0 : stroke);
  const distance = Math.max(0, travel - start), turns = Math.floor(distance / cycle);
  const phase = Math.min(1, (distance - turns * cycle) / stroke);
  const slide = phase * phase * (3 - 2 * phase);
  return {
    angle: Math.sign(rotation) * (travel - cycle * (turns + slide)),
    open: motion * Math.sin(Math.PI * phase) ** 2,
  };
}

export function animateRunaboutDriver(figure: Boater, wheelRest: THREE.Vector3, wheelPivot: THREE.Vector3, wheelAxis: THREE.Vector3) {
  let disposed = false, quiet = 0, transfer = 0, surge = NaN, throttle = NaN, acceleration = 0;
  let lastRotation = 0, wheelMotion = 0;
  const throttleCenter = new THREE.Vector3();
  const clothing = figure.ready.then(() => {
    if (disposed) return;
    dressHelmsman(figure);
    shadeHelmContact(figure.group, wheelPivot, wheelAxis, wheelRest, throttleCenter);
  });
  const jacket = fittedVest().then(asset => {
    if (!disposed) figure.attach('chest', asset.clone(true));
  });
  const tangent = new THREE.Vector3(), radius = new THREE.Vector3();
  const wheelElbow = new THREE.Vector3(-.26, -.96, -.61);
  const leverElbow = new THREE.Vector3(-.26, -.94, .43);
  const elbows: [THREE.Vector3, THREE.Vector3] = [wheelElbow, new THREE.Vector3()];
  const starboardElbow = wheelElbow.clone().setZ(-wheelElbow.z);
  const right: Grip = { at: new THREE.Vector3(), along: new THREE.Vector3(), radius: .014 };
  return {
    ready: Promise.all([clothing, jacket]),
    update(boat: Boat, pose: SeatPose, pivot: THREE.Vector3, axis: THREE.Vector3, wheelAngle: number, left: Grip, lever: Grip, delta: number) {
      const dt = clamp(delta, 0, .12), speed = boat.surge;
      const reset = !Number.isFinite(surge) || Math.abs(speed - surge) > 6;
      const raw = reset || dt < .001 ? 0 : clamp((speed - surge) / dt, -7, 7);
      acceleration = THREE.MathUtils.damp(reset ? 0 : acceleration, raw, 5, dt);
      quiet = reset || Math.abs(throttle - boat.throttle) > .0002 ? 0 : quiet + dt;
      surge = speed; throttle = boat.throttle;
      throttleCenter.copy(lever.at);
      const cruising = quiet > .55 && speed > 4 && boat.throttle > .12;
      transfer = reset ? 0 : clamp(transfer + (cruising ? 2.1 : -3.4) * dt, 0, 1);
      const blend = transfer * transfer * (3 - 2 * transfer);
      const wheelSpeed = Math.abs(wheelAngle - lastRotation) / Math.max(dt, .001);
      wheelMotion = THREE.MathUtils.damp(wheelMotion, Math.min(1, wheelSpeed / .9), 24, dt);
      lastRotation = wheelAngle;
      const port = steeringGrip(wheelAngle, wheelAngle < 0, wheelMotion);
      const starboard = steeringGrip(wheelAngle, wheelAngle > 0, wheelMotion);
      left.release = port.open * (.25 + .43 * blend);
      left.at.sub(pivot).applyAxisAngle(axis, port.angle - wheelAngle).add(pivot).addScaledVector(axis, .009 * left.release);
      left.along.applyAxisAngle(axis, port.angle - wheelAngle);
      radius.copy(wheelRest).applyAxisAngle(axis, starboard.angle);
      tangent.crossVectors(wheelRest, axis).normalize();
      const neutralAngle = Math.atan2(axis.dot(right.along.crossVectors(lever.along, tangent)), lever.along.dot(tangent));
      right.at.copy(radius).add(pivot).addScaledVector(axis, .006 * starboard.open).lerp(lever.at, 1 - blend);
      const lift = Math.sin(blend * Math.PI);
      right.at.y += .075 * lift;
      right.at.addScaledVector(lever.along, .052 * lift);
      right.along.copy(lever.along).applyAxisAngle(axis, (neutralAngle + starboard.angle) * blend).negate();
      right.rim ??= {face: axis, blend: 0};
      right.rim.blend = blend;
      right.rim.throttleRoll = throttle * (throttle < 0 ? .33 : .12);
      right.release = Math.max(Math.sin(transfer * Math.PI), .68 * blend * starboard.open);
      right.cock = THREE.MathUtils.lerp(.20,.13,blend);
      right.radius = THREE.MathUtils.lerp(.019, .014, blend);
      const load = clamp(boat.omega.y * speed / 9.81, -.85, .85);
      pose.lean = -.07 + .095 * boat.plane - .018 * acceleration;
      pose.side = clamp(-.65 * boat.roll - .19 * load, -.28, .28);
      pose.twist = .16 * load + .10 * boat.steer;
      pose.look = [clamp(boat.steer * .85 + load * .36, -.67, .67), -.62 * boat.pitch];
      elbows[1].lerpVectors(leverElbow, starboardElbow, blend);
      pose.elbows = elbows;
      pose.right = right;
    },
    dispose() { disposed = true; },
  };
}
