import * as THREE from 'three';
import { wavesGLSL } from '../waves/diveWaves';

export const wakeUniforms = {
  wakes: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -100, 0)) },
  washFront: { value: new THREE.Vector4(0, 0, -100, 0) },
  washAxis: { value: new THREE.Vector3(1, 0, 0.28) },
};
export const wakeGLSL = `
  uniform vec4 wakes[4],washFront;
  uniform vec3 washAxis;
  vec3 portWave(vec2 p){
    float age=diveTime-washFront.z;
    if(age<0.||age>1.65)return vec3(0.);
    vec2 axis=washAxis.xy,side=vec2(-axis.y,axis.x),offset=p-washFront.xy;
    float across=dot(offset,side),span=washAxis.z+.17*age;
    float along=dot(offset,axis)+.56*across*across/span-age*.48;
    float envelope=washFront.w*smoothstep(0.,.09,age)*exp(-1.9*age-along*along*32.-across*across/(span*span));
    float phase=along*25.,height=envelope*sin(phase);
    float derivative=envelope*25.*cos(phase)-64.*along*height;
    return vec3(height,derivative*(axis+side*(1.12*across/span))-2.*across/(span*span)*height*side);
  }
  vec3 wakeWave(vec2 p){
    vec3 result=portWave(p);
    for(int i=0;i<4;i++){
      vec4 wake=wakes[i];float age=diveTime-wake.z;vec2 delta=p-wake.xy;
      if(age<0.||age>5.||dot(delta,delta)>24.)continue;
      float r=length(delta),d=r-age*.63;
      float amp=wake.w*exp(-d*d*5.-age*.55)*smoothstep(0.,.16,age);
      float phase=d*19.;
      result+=vec3(amp*sin(phase),amp*(19.*cos(phase)-10.*d*sin(phase))*delta/max(.04,r));
    }
    return result;
  }`;

export const surfaceWaves = `${wavesGLSL}${wakeGLSL}
  float surfaceY(vec2 p,float range){
    return longWave(p).x+wakeWave(p).x+rippleHeight(p,gustAt(p))*(1.-smoothstep(1.8,7.,range));
  }`;

export const surfaceVertex = `${surfaceWaves}
  uniform float diveLevel;
  varying vec3 world;
  void main(){
    vec2 p=position.xz+cameraPosition.xz;
    world=vec3(p.x,diveLevel+surfaceY(p,length(position.xz)),p.y);
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }`;

export function surfaceGrid() {
  const geometry = new THREE.PlaneGeometry(2, 2, 160, 160).rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position;
  const stretch = (n: number) => n * 3.2 + Math.sign(n) * Math.pow(Math.abs(n), 3.5) * 455;
  for (let i = 0; i < positions.count; i++) positions.setXYZ(i, stretch(positions.getX(i)), 0, stretch(positions.getZ(i)));
  return geometry;
}

export function surfaceDistances(geometry: THREE.BufferGeometry, uniforms: Record<string, THREE.IUniform>) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RedFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0);
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: surfaceVertex,
    fragmentShader: `varying vec3 world;void main(){gl_FragColor=vec4(length(world-cameraPosition),0.,0.,1.);}`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return { target, scene };
}
