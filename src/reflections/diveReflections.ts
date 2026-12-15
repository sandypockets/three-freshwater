import * as THREE from 'three';

export const reflectionGLSL = `
  uniform sampler2D mirrorImage,mirrorDepth;
  uniform mat4 mirrorMatrix,mirrorInverse;
  uniform float mirrorFocalPixels;
  vec4 reflectedScene(vec3 hit,vec3 direction,float cone){
    vec4 clip=mirrorMatrix*vec4(direction,0.);
    if(clip.w<.001)return vec4(0.);
    vec2 uv=.5+.5*clip.xy/clip.w;
    float extent=1.;
    float depth=texture2D(mirrorDepth,clamp(uv,.001,.999)).r;
    if(depth<.999999&&all(greaterThan(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)))){
      vec4 point=mirrorInverse*vec4(uv*2.-1.,depth*2.-1.,1.);
      if(abs(point.w)>.000001){
        float travel=clamp(dot(point.xyz/point.w-hit,direction),.08,1500.);
        clip=mirrorMatrix*vec4(hit+direction*travel,1.);
        uv=.5+.5*clip.xy/max(.001,clip.w);
        extent=clamp(travel/max(.01,clip.w),0.,1.8);
      }
    }
    vec2 edge=smoothstep(vec2(0.),vec2(.042),min(uv,1.-uv));
    float lod=clamp(log2(1.+mirrorFocalPixels*cone*extent),.7,5.6);
    return textureLod(mirrorImage,clamp(uv,.001,.999),lod)*(edge.x*edge.y*step(.001,clip.w));
  }`;

export function createPlanarReflection(interval = .16, width = 768, height = 480, samples = 2, overscan = 1) {
  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    samples,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  target.depthTexture = new THREE.DepthTexture(target.width, target.height, THREE.UnsignedIntType);
  const camera = new THREE.PerspectiveCamera();
  const transform = new THREE.Matrix4(), inverse = new THREE.Matrix4();
  const focalPixels = { value: 1 };
  const aim = new THREE.Vector3();
  const clearColour = new THREE.Color();
  const down = new THREE.Vector3(0, -1, 0);
  const surfacePlane = new THREE.Plane(),
    clip = new THREE.Vector4(),
    farCorner = new THREE.Vector4();
  let refreshed = -Infinity;
  const lastEye = new THREE.Vector3(), lastView = new THREE.Quaternion();

  function update(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    eye: THREE.PerspectiveCamera,
    surface: number,
    time: number,
  ) {
    if (time >= refreshed && time - refreshed < interval && lastEye.distanceToSquared(eye.position) < 36 && Math.abs(lastView.dot(eye.quaternion)) > .996) return false;
    refreshed = time;
    lastEye.copy(eye.position); lastView.copy(eye.quaternion);
    camera.layers.mask = eye.layers.mask;
    camera.position.copy(eye.position);
    camera.position.y = 2 * surface - eye.position.y;
    camera.up.set(0, 1, 0).applyQuaternion(eye.quaternion).reflect(down);
    eye.getWorldDirection(aim).reflect(down).add(camera.position);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    camera.projectionMatrix.copy(eye.projectionMatrix);
    camera.projectionMatrix.elements[0] /= overscan;
    camera.projectionMatrix.elements[5] /= overscan;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    focalPixels.value = target.height * camera.projectionMatrix.elements[5] * 0.5;
    surfacePlane.normal.set(0, 1, 0);
    surfacePlane.constant = -surface - 0.02;
    surfacePlane.applyMatrix4(camera.matrixWorldInverse);
    clip.set(surfacePlane.normal.x, surfacePlane.normal.y, surfacePlane.normal.z, surfacePlane.constant);
    farCorner.set(Math.sign(clip.x), Math.sign(clip.y), 1, 1).applyMatrix4(camera.projectionMatrixInverse);
    const denominator = clip.dot(farCorner);
    if (denominator > 0.0001) {
      clip.multiplyScalar(2 / denominator);
      const projection = camera.projectionMatrix.elements;
      projection[2] = clip.x;
      projection[6] = clip.y;
      projection[10] = clip.z + 1;
      projection[14] = clip.w;
    }
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    transform.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    inverse.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    const previous = renderer.getRenderTarget();
    const shadows = renderer.shadowMap.autoUpdate;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColour);
    try {
      renderer.setClearColor(0, 0);
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(clearColour, alpha);
      renderer.shadowMap.autoUpdate = shadows;
    }
    return true;
  }
  return {
    uniforms: {
      mirrorImage: { value: target.texture },
      mirrorDepth: { value: target.depthTexture },
      mirrorMatrix: { value: transform },
      mirrorInverse: { value: inverse },
      mirrorFocalPixels: focalPixels,
    },
    update, target,
    dispose() { target.dispose(); },
    invalidate() {
      refreshed = -Infinity;
    },
  };
}
