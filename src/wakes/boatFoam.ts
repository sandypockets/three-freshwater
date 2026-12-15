import * as THREE from 'three';

export function foamPixels() {
  const cells = 12, size = 192, pixels = new Uint8Array(size * size * 4);
  let seed = 721;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const sites = Array.from({ length: cells * cells }, () => [random(), random(), random()]);
  const site = (x: number, y: number) => sites[((y + cells) % cells) * cells + (x + cells) % cells];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x * cells / size, v = y * cells / size, ix = Math.floor(u), iy = Math.floor(v);
    let first = Infinity, second = Infinity;
    for (let j = iy - 1; j <= iy + 1; j++) for (let i = ix - 1; i <= ix + 1; i++) {
      const [dx, dy] = site(i, j), distance = (i + dx - u) ** 2 + (j + dy - v) ** 2;
      if (distance < first) { second = first; first = distance; }
      else second = Math.min(second, distance);
    }
    const a = THREE.MathUtils.smoothstep(u - ix, 0, 1), b = THREE.MathUtils.smoothstep(v - iy, 0, 1);
    const lo = THREE.MathUtils.lerp(site(ix, iy)[2], site(ix + 1, iy)[2], a);
    const hi = THREE.MathUtils.lerp(site(ix, iy + 1)[2], site(ix + 1, iy + 1)[2], a);
    const p = (y * size + x) * 4;
    pixels[p] = 255 * (1 - THREE.MathUtils.smoothstep(Math.sqrt(second) - Math.sqrt(first), .025, .27));
    pixels[p + 1] = 255 * THREE.MathUtils.lerp(lo, hi, b);
    pixels[p + 2] = 255 * Math.min(1, Math.sqrt(first));
    pixels[p + 3] = 255;
  }
  return pixels;
}

export function foamTexture(pixels = foamPixels()) {
  const size = Math.sqrt(pixels.length / 4);
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export const foamPattern = /* glsl */`
  uniform sampler2D bubbles;
  uniform vec3 light;
  vec3 froth(vec2 p, float age) {
    vec2 drift = vec2(.08, -.045) * age;
    vec2 curl = vec2(texture2D(bubbles, p * .09 + drift * .06).g,
                     texture2D(bubbles, p * .12 - drift * .04 + .43).g) - .5;
    vec2 uv = p + curl * .60 + drift;
    vec3 eddy = texture2D(bubbles, uv * vec2(.32,.41)).rgb;
    vec3 fine = texture2D(bubbles, mat2(.72,.69,-.69,.72) * uv * 1.16 - drift * .19).rgb;
    float lace = max(eddy.r * .84, fine.r * .54);
    return vec3(eddy.g * .66 + fine.g * .34, lace, fine.b);
  }
  vec3 foamLight(float density) {
    return light * mix(vec3(.25,.46,.48), vec3(.91,.96,.94), density);
  }
`;

export const surfaceBlend = {
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetUnits: -3,
  side: THREE.DoubleSide, forceSinglePass: true,
};
