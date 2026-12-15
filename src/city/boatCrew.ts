import * as THREE from 'three';
import { buildBoater, type SeatPose, type Grip } from './boater';
import type { Boat } from './boat';
import { fromBlender, type BoatMeta } from './boatAsset';
import type { BoatView } from './boatCamera';
import { animateRunaboutDriver, helmOutfit } from './runaboutDriver';

export function seatBoatCrew(group: THREE.Group, meta: BoatMeta) {
  const pair = (points: [number[], number[]]): [THREE.Vector3, THREE.Vector3] => [fromBlender(points[0]), fromBlender(points[1])];
  function seat(hip: number[], heels: [number[], number[]], knees?: [number[], number[]]) {
    const figure = buildBoater({ seed: hip === meta.bow_seat ? 2 : 1, outfit: meta.id === 'runabout' ? helmOutfit : undefined, detailedHands: meta.id === 'runabout' });
    group.add(figure.group);
    const pose: SeatPose = { hip: fromBlender(hip), heels: pair(heels), knees: knees && pair(knees), forward: new THREE.Vector3(1, 0, 0), left: null, right: null };
    return { figure, pose };
  }
  if (!meta.seat || !meta.heels) return;
  const driver = seat(meta.seat, meta.heels, meta.knees);
  const bow = meta.bow_seat && meta.bow_heels ? seat(meta.bow_seat, meta.bow_heels, meta.bow_knees) : undefined;
  const wheel = meta.parts?.helm_wheel, lever = meta.parts?.throttle;
  const pivot = fromBlender(wheel?.pivot), axis = fromBlender(wheel?.axis).normalize();
  const leverPivot = fromBlender(lever?.pivot), leverAxis = fromBlender(lever?.axis).normalize();
  const wheelRest = fromBlender(meta.hands?.[0]).sub(pivot), leverRest = fromBlender(meta.throttle_grip).sub(leverPivot);
  const helmsman = meta.id === 'runabout' && meta.hands
    ? animateRunaboutDriver(driver.figure, fromBlender(meta.hands[1]).sub(pivot), pivot, axis)
    : undefined;
  const wheelGrip: Grip = { at: new THREE.Vector3(), along: new THREE.Vector3(), radius: .014 };
  if (helmsman) {
    wheelGrip.rim = {face: axis, blend: 1};
    wheelGrip.cock = .13;
  }
  const leverGrip: Grip = { at: new THREE.Vector3(), along: new THREE.Vector3(0, 0, 1), radius: .017 };
  const top = () => ({ at: new THREE.Vector3(), along: new THREE.Vector3(), radius: .017 });
  const paddleGrips = [[top(), top()], [top(), top()]];
  return {
    ready: Promise.all([driver.figure.ready, bow?.figure.ready, helmsman?.ready]),
    paddle(stern: boolean, knob: THREE.Vector3, shaft: THREE.Vector3, across: THREE.Vector3, phase: number, rest: number) {
      const rower = stern ? driver : bow;
      if (!rower) return;
      const [upper, lower] = paddleGrips[stern ? 0 : 1];
      upper.at.copy(knob); upper.along.copy(across);
      lower.at.copy(knob).addScaledVector(shaft, .54); lower.along.copy(shaft);
      rower.pose.left = stern ? upper : lower;
      rower.pose.right = stern ? lower : upper;
      const reach = Math.cos(phase * Math.PI * 2) * (1 - rest);
      rower.pose.lean = .12 + .22 * reach;
      rower.pose.twist = (stern ? -1 : 1) * .3 * reach;
    },
    update(boat: Boat, view: BoatView, delta: number, wheelAngle: number) {
      if (wheel && lever && boat.spec.engine) {
        wheelGrip.along.copy(wheelRest).applyAxisAngle(axis, wheelAngle);
        wheelGrip.at.copy(pivot).add(wheelGrip.along);
        wheelGrip.along.crossVectors(axis, wheelGrip.along).normalize();
        if (helmsman) wheelGrip.along.negate();
        leverGrip.at.copy(leverRest).applyAxisAngle(leverAxis, boat.throttle * (lever.travel ?? .7)).add(leverPivot);
        driver.pose.left = wheelGrip; driver.pose.right = leverGrip;
        if (helmsman) helmsman.update(boat, driver.pose, pivot, axis, wheelAngle, wheelGrip, leverGrip, delta);
        else driver.pose.look = [boat.steer * .7, 0];
      }
      driver.figure.headless(view === 'helm');
      driver.figure.pose(driver.pose, delta);
      bow?.figure.pose(bow.pose, delta);
    },
    eye: (out: THREE.Vector3) => driver.figure.eye(out),
    dispose() { helmsman?.dispose(); driver.figure.dispose(); bow?.figure.dispose(); },
  };
}
