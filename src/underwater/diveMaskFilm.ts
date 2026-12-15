import * as THREE from 'three';
import { surfaceWaves } from '../water/diveSurface';

export const screenVertex = `varying vec2 uvScreen;void main(){uvScreen=uv;gl_Position=vec4(position.xy,0.,1.);}`;
export const portGLSL = `
  uniform mat4 basis,unproject;
  uniform vec3 eye;
  uniform float lensReach,diveLevel;
  vec3 viewAt(vec2 uv,float depth){
    vec4 v=unproject*vec4(2.*uv-1.,depth*2.-1.,1.);return v.xyz/v.w;
  }
  vec3 rayAt(vec2 uv){return mat3(basis)*normalize(viewAt(uv,.5));}
  vec3 portAt(vec2 uv){
    vec2 radial=2.*uv-1.;vec3 ray=rayAt(uv);
    float curve=(lensReach-.20)*dot(radial,radial)*.26;
    return eye+ray*lensReach*(1.-curve)/max(.15,dot(ray,-basis[2].xyz));
  }
  float portGap(vec3 glass){return glass.y-diveLevel-surfaceY(glass.xz,length(glass.xz-eye.xz));}
`;

export function createMaskFilm(shared: Record<string, THREE.IUniform>, geometry: THREE.BufferGeometry, camera: THREE.Camera) {
  const buffer = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  let read = buffer(), write = buffer(), last = -Infinity, lastReach = 0;
  const uniforms = {
    ...shared,
    filmLast: { value: read.texture },
    filmDt: { value: 0 },
    initialWet: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: screenVertex, depthTest: false, depthWrite: false,
    fragmentShader: `varying vec2 uvScreen;uniform sampler2D filmLast;
      uniform float filmDt,initialWet;uniform vec2 pixelSize;
      ${surfaceWaves}${portGLSL}
      void main(){
        vec2 uv=uvScreen;
        vec2 up=vec2(basis[0].y*pixelSize.x/pixelSize.y,basis[1].y);
        float channels=windNoise(vec2(uv.x*29.+windNoise(uv*6.)*1.3,uv.y*3.2));
        vec2 flow=up*(.11+.30*channels)*filmDt;
        float gap=portGap(portAt(uv));
        float contact=1.-smoothstep(-.002,.002,gap);
        vec3 old=texture2D(filmLast,uv).rgb;
        vec3 upstream=texture2D(filmLast,clamp(uv+flow,0.,1.)).rgb;
        if(initialWet>=0.){old=vec3(vec2(max(contact,initialWet)),0.);upstream=old;}
        float remaining=upstream.r*exp(-filmDt*(1.8+2.5*(1.-channels)));
        float film=max(contact,remaining);
        float trapped=max(0.,contact-old.g)*(1.-old.r*.7);
        float front=contact*min(1.,trapped+old.b*exp(-filmDt*(4.2+2.4*channels)));
        gl_FragColor=vec4(film,contact,front,1.);
      }`,
  });
  const scene = new THREE.Scene(), mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const texel = new THREE.Vector2();
  return {
    texel,
    reset() { last = -Infinity; },
    prepare(renderer: THREE.WebGLRenderer) { void renderer.compileAsync(scene, camera); },
    update(renderer: THREE.WebGLRenderer, width: number, height: number, reach: number, wet: boolean, time: number) {
      const scale = 144 / Math.max(width, height);
      const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
      const reset = time - last > 0.24 || lastReach !== reach || read.width !== w || read.height !== h;
      read.setSize(w, h);
      write.setSize(w, h);
      texel.set(1 / w, 1 / h);
      uniforms.initialWet.value = reset ? Number(wet) : -1;
      uniforms.filmDt.value = Math.min(.08, Math.max(0, time - last));
      uniforms.filmLast.value = read.texture;
      renderer.setRenderTarget(write);
      renderer.render(scene, camera);
      [read, write] = [write, read];
      last = time;
      lastReach = reach;
      return read.texture;
    },
  };
}
