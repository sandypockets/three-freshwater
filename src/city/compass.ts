const VARIATION = 13;
/** World axes as (east, north), as geo.ts has them. */
const EAST = [-.603, -.7978], NORTH = [-.7978, .603];
/** The compass heading, in degrees, of something pointing along (x, z). */
export function compass(x: number, z: number) {
  const east = x * EAST[0] + z * EAST[1], north = x * NORTH[0] + z * NORTH[1];
  return ((Math.atan2(east, north) * 180 / Math.PI + VARIATION) % 360 + 360) % 360;
}
