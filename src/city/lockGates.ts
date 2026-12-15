type P = [number, number];
/** Each gate, from the river up: its two hinges (on the left and right walls), the point where its leaves meet, its coping. */
export const GATES: { left: P; right: P; mitre: P; coping: number }[] = [
  [[-6.35, 52], [4.55, 52], [-.9, 48.9], 4.44], [[-6, 10.6], [5, 10.6], [-.5, 7.5], 4.45], [[-5.6, -30.5], [5.1, -30.5], [-.25, -33.6], 9.23],
  [[-5.5, -71.6], [5.15, -71.6], [-.175, -74.7], 9.47], [[-5.25, -112.8], [5.7, -112.8], [.225, -115.9], 12.5], [[-4.95, -153.7], [6, -153.7], [.525, -156.8], 15.58],
  [[-4.6, -194.7], [6.2, -194.7], [.8, -197.8], 18.5], [[-4.5, -235.6], [6.4, -235.6], [.95, -238.7], 21.98], [[-4.5, -276.4], [6.45, -276.4], [.975, -279.5], 21.98],
].map(([left, right, mitre, coping]) => ({ left: left as P, right: right as P, mitre: mitre as P, coping: coping as number }));

/** Whether a point (scene x, z) lies on one of the gates' leaves as they stand shut, within `reach` metres of a leaf's line. */
export function onLockGate(x: number, z: number, reach = 1.6) {
  if (x < -8 || x > 8.5 || z > 56 || z < -284) return false;
  for (const g of GATES) for (const hinge of [g.left, g.right]) {
    const dx = g.mitre[0] - hinge[0], dz = g.mitre[1] - hinge[1], length = Math.hypot(dx, dz), ux = dx / length, uz = dz / length;
    const rx = x - hinge[0], rz = z - hinge[1], along = rx * ux + rz * uz;
    if (along > -.3 && along < length + .5 && Math.abs(-rx * uz + rz * ux) < reach) return true;
  }
  return false;
}
