import * as THREE from 'three';
import { stableWaterShadows } from './boatReflection';

const resolution = 1024;
const span = 9.6;
const depthRange = 12;
const enabled = 'defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && NUM_DIR_LIGHT_SHADOWS == 3';

const vertex = `
  #if ${enabled}
    uniform mat3 deckAxes, hullAxes;
    uniform vec3 deckCentre, deckSun, hullHalfSize;
    varying vec3 deckUV;
  #endif`;

const project = `
  #if ${enabled}
    vec3 offset = worldPosition.xyz - deckCentre;
    vec3 deckPoint = deckAxes * offset;
    vec3 deckNormal = deckAxes * shadowWorldNormal;
    deckPoint += deckNormal * (deckNormal.z < 0. ? -.016 : .016);
    deckUV = .5 + (deckPoint + vec3(0.,0.,.006)) * vec3(${1 / span}, ${1 / span}, ${-1 / depthRange});
    vec3 localSun = hullAxes * deckSun;
    vec3 toEdge = (hullHalfSize - sign(localSun) * (hullAxes * offset)) / max(abs(localSun), vec3(.0001));
    float exitDistance = max(0., min(toEdge.x, min(toEdge.y, toEdge.z)));
    vec4 outside = vec4(worldPosition.xyz + deckSun * exitDistance, 1.);
    #pragma unroll_loop_start
    for ( int i = 0; i < 3; i ++ ) {
      vDirectionalShadowCoord[ i ].z = (directionalShadowMatrix[ i ] * outside).z;
    }
    #pragma unroll_loop_end
  #endif`;

const fragment = `
  #if ${enabled}
    #define PONTOON_SHADOW
    uniform highp sampler2DShadow deckMap;
    varying vec3 deckUV;
    float deckVisibility() {
      vec3 d = vec3(.58, -.58, 0.) / ${resolution.toFixed(1)};
      return .25 * (texture(deckMap, deckUV + d.xxz) + texture(deckMap, deckUV + d.xyz)
                  + texture(deckMap, deckUV + d.yxz) + texture(deckMap, deckUV + d.yyz));
    }
  #endif`;

export function pontoonShadow(group: THREE.Group, hull: THREE.Object3D) {
  const bounds = new THREE.Box3().setFromObject(hull).expandByScalar(.18);
  const origin = bounds.getCenter(new THREE.Vector3()), halfSize = bounds.getSize(new THREE.Vector3()).multiplyScalar(.5);
  const map = new THREE.DepthTexture(resolution, resolution, THREE.UnsignedShortType);
  map.compareFunction = THREE.LessEqualCompare;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  const target = new THREE.WebGLRenderTarget(resolution, resolution, { format: THREE.RedFormat, depthTexture: map });
  const half = span / 2;
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 1, 1 + depthRange);
  const scene = new THREE.Scene();
  const caster = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, colorWrite: false });
  scene.overrideMaterial = caster;
  scene.matrixWorldAutoUpdate = false;
  const variants = new THREE.Group();
  variants.add(new THREE.Mesh(undefined, caster), new THREE.SkinnedMesh(undefined, caster));
  const axes = new THREE.Matrix3(), hullAxes = new THREE.Matrix3(), centre = new THREE.Vector3(), light = new THREE.Vector3();
  const uniforms = {
    deckMap: { value: map }, deckAxes: { value: axes }, deckCentre: { value: centre }, deckSun: { value: light },
    hullAxes: { value: hullAxes }, hullHalfSize: { value: halfSize },
  };
  const receivers = new Set<THREE.MeshStandardMaterial>();
  group.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !object.receiveShadow) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material instanceof THREE.MeshStandardMaterial) receivers.add(material);
    }
  });
  for (const material of receivers) {
    const dress = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + '-pontoon-shadow';
    material.onBeforeCompile = function(shader, renderer) {
      dress.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + vertex)
        .replace('#include <shadowmap_vertex>', '#include <shadowmap_vertex>' + project);
      shader.fragmentShader = stableWaterShadows(shader.fragmentShader).replace('#include <common>', '#include <common>' + fragment);
    };
  }
  function collect(object: THREE.Object3D) {
    if (object.castShadow && object instanceof THREE.Mesh) scene.children.push(object);
  }
  return {
    variants, target,
    render(renderer: THREE.WebGLRenderer, sun: THREE.Vector3) {
      group.updateMatrixWorld(true);
      centre.copy(origin).applyMatrix4(group.matrixWorld);
      hullAxes.setFromMatrix4(group.matrixWorld).transpose();
      light.copy(sun).normalize();
      camera.position.copy(centre).addScaledVector(light, 1 + depthRange / 2);
      camera.lookAt(centre);
      camera.updateMatrixWorld();
      axes.setFromMatrix4(camera.matrixWorldInverse);
      const previous = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
      try {
        group.traverseVisible(collect);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
      } finally {
        scene.children.length = 0;
        renderer.setRenderTarget(previous, face, mip);
      }
    },
    release() { target.dispose(); },
    dispose() { target.dispose(); caster.dispose(); },
  };
}
