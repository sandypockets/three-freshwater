const ORIGIN = [367545.277, 5032144.663], DIVISOR = .603 ** 2 + .7978 ** 2;
/** The scene's vertical zero, in metres above sea level (CGVD2013). */
export const ZERO = 42.27;
// Transverse Mercator on GRS80 (Krüger series, good to well under a millimetre here).
const A = 6378137, F = 1 / 298.257222101, K0 = .9999, LON0 = -76.5 * Math.PI / 180, FALSE_EAST = 304800;
const N = F / (2 - F), RECT = A / (1 + N) * (1 + N * N / 4 + N ** 4 / 64);
const ALPHA = [N / 2 - 2 * N * N / 3 + 5 * N ** 3 / 16, 13 * N * N / 48 - 3 * N ** 3 / 5, 61 * N ** 3 / 240];
const BETA = [N / 2 - 2 * N * N / 3 + 37 * N ** 3 / 96, N * N / 48 + N ** 3 / 15, 17 * N ** 3 / 480];
const DELTA = [2 * N - 2 * N * N / 3 - 2 * N ** 3, 7 * N * N / 3 - 8 * N ** 3 / 5, 56 * N ** 3 / 15];
const E = Math.sqrt(F * (2 - F));

/** Scene x, z → longitude and latitude in degrees. */
export function localToGeo(x: number, z: number): [number, number] {
  const east = ORIGIN[0] + (-.603 * x - .7978 * z) / DIVISOR, north = ORIGIN[1] + (-.7978 * x + .603 * z) / DIVISOR;
  const xi = north / (K0 * RECT), eta = (east - FALSE_EAST) / (K0 * RECT);
  let xi0 = xi, eta0 = eta;
  for (let j = 1; j <= 3; j++) { xi0 -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta); eta0 -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta); }
  const chi = Math.asin(Math.sin(xi0) / Math.cosh(eta0));
  let phi = chi;
  for (let j = 1; j <= 3; j++) phi += DELTA[j - 1] * Math.sin(2 * j * chi);
  return [(LON0 + Math.atan2(Math.sinh(eta0), Math.cos(xi0))) * 180 / Math.PI, phi * 180 / Math.PI];
}

/** Longitude and latitude in degrees → scene x, z. */
export function geoToLocal(lon: number, lat: number): [number, number] {
  const phi = lat * Math.PI / 180, lambda = lon * Math.PI / 180 - LON0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - E * Math.atanh(E * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lambda)), eta = Math.atanh(Math.sin(lambda) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  for (let j = 1; j <= 3; j++) { x += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta); y += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta); }
  const e = FALSE_EAST + K0 * RECT * x - ORIGIN[0], n = K0 * RECT * y - ORIGIN[1];
  return [-.603 * e - .7978 * n, -.7978 * e + .603 * n];
}

/**
 * Longitude and latitude near the scene as second-order polynomials of x and z, for a shader: each is
 * [at the origin, d/dx, d/dz, d²/dx² / 2, d²/dxdz, d²/dz² / 2], in degrees and metres. Good to a metre or so
 * within the Ottawa example area.
 */
export function geoSeries() {
  const H = 4000, at = (x: number, z: number, which: 0 | 1) => localToGeo(x, z)[which];
  return ([0, 1] as const).map(which => {
    const c = at(0, 0, which), px = at(H, 0, which), mx = at(-H, 0, which), pz = at(0, H, which), mz = at(0, -H, which);
    const cross = (at(H, H, which) - at(H, -H, which) - at(-H, H, which) + at(-H, -H, which)) / (4 * H * H);
    return [c, (px - mx) / (2 * H), (pz - mz) / (2 * H), (px - 2 * c + mx) / (2 * H * H), cross, (pz - 2 * c + mz) / (2 * H * H)];
  });
}
