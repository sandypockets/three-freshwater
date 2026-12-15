import * as THREE from 'three';

export function createSurfaceProbe(side: 'air' | 'water') {
  const air = side === 'air', size = air ? 512 : 256, near = 0.065, far = air ? 250000 : 112;
  const target = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const range = new THREE.CubeDepthTexture(size, THREE.UnsignedIntType);
  const attachment: { depthTexture: THREE.DepthTexture<THREE.CubeDepthTextureImageData | THREE.DepthTextureImageData> | null } = target;
  attachment.depthTexture = range;
  const camera = new THREE.CubeCamera(near, far, target);
  if (air) camera.layers.enable(2);
  const origins = Array.from({ length: 6 }, () => new THREE.Vector3());
  let refreshed = -Infinity, lastDay = -1, lastLamp = false, settle = 0, face = -1;
  return {
    texture: target.texture,
    uniforms: {
      [`${side}Radiance`]: { value: target.texture },
      [`${side}Range`]: { value: range },
      [`${side}Origins`]: { value: origins },
      [`${side}Clip`]: { value: new THREE.Vector2(near, far) },
    },
    update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Vector3, level: number, time: number, day: number, lamp = false) {
      const moved = Math.hypot(eye.x - camera.position.x, eye.z - camera.position.z);
      const jump = refreshed === -Infinity || moved > 30 || Math.abs(camera.position.y - level) > 1;
      if (jump) { face = -1; settle = time + 3; }
      if (face < 0) {
        const interval = air ? (time < settle ? 0.7 : 5) : 0.42;
        if (!jump && moved < (air ? 1.6 : 0.75) && lamp === lastLamp && Math.abs(day - lastDay) < 0.035 && time - refreshed < interval) return;
        camera.position.set(eye.x, level + (air ? 0.23 : -0.22), eye.z);
        camera.updateMatrixWorld();
        refreshed = time;
        lastDay = day;
        lastLamp = lamp;
        face = 0;
      }
      const shadows = renderer.shadowMap, auto = shadows.autoUpdate, dirty = shadows.needsUpdate;
      const previous = renderer.getRenderTarget(), previousFace = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
      try {
        shadows.autoUpdate = shadows.needsUpdate = false;
        if (jump) {
          camera.update(renderer, scene);
          origins.forEach((v) => v.copy(camera.position));
          face = -1;
        } else {
          target.texture.generateMipmaps = face === 5;
          renderer.setRenderTarget(target, face);
          renderer.render(scene, camera.children[face] as THREE.PerspectiveCamera);
          origins[face].copy(camera.position);
          face = face === 5 ? -1 : face + 1;
        }
      } finally {
        target.texture.generateMipmaps = true;
        renderer.setRenderTarget(previous, previousFace, mip);
        shadows.autoUpdate = auto;
        shadows.needsUpdate = dirty;
      }
    },
  };
}

export type SurfaceProbe = ReturnType<typeof createSurfaceProbe>;

export const probeLookup = `
  int cubeFace(vec3 d){
    vec3 a=abs(d);
    if(a.x>=max(a.y,a.z))return d.x>0.?0:1;
    if(a.y>=a.z)return d.y>0.?2:3;
    return d.z>0.?4:5;
  }
  ${(['air', 'water'] as const).map((name) => `
    uniform samplerCube ${name}Radiance,${name}Range;
    uniform vec2 ${name}Clip; uniform vec3 ${name}Origins[6];
    vec3 ${name}Light(vec3 hit,vec3 ray,float lod){
      vec3 lookup=ray;
      for(int i=0;i<2;i++){
        float depth=textureLod(${name}Range,lookup,0.).r;
        if(depth>=.999999)break;
        vec3 delta=hit-${name}Origins[cubeFace(lookup)];
        vec3 a=abs(lookup);
        float faceZ=${name}Clip.x / (1.-depth*(1.-${name}Clip.x/${name}Clip.y));
        float radius=faceZ/max(a.x,max(a.y,a.z));
        float along=dot(delta,ray);
        float reach=sqrt(max(0.,radius*radius-dot(delta,delta)+along*along))-along;
        if(reach<.025)break;
        lookup=normalize(delta+ray*reach);
      }
      return textureLod(${name}Radiance,lookup,lod).rgb;
    }`).join('\n')}
`;
