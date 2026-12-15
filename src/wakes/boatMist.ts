import * as THREE from 'three';
import { cockpitVolume } from '../boating/runaboutInterior';

const capacity = 800;

export function createBoatMist(uniforms: Record<string,THREE.IUniform>) {
  const cube = new THREE.BoxGeometry(2,2,2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(cube.index);
  geometry.setAttribute('position',cube.getAttribute('position'));
  const attribute = (name:string) => {
    const buffer = new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name,buffer);
    return buffer;
  };
  const source = attribute('source');
  const motion = attribute('motion');
  geometry.instanceCount = 0;
  const material = new THREE.ShaderMaterial({
    uniforms, transparent:true, depthWrite:false,
    vertexShader:`
      ${cockpitVolume}
      attribute vec4 source,motion;
      uniform vec3 spraySun;
      uniform float time;
      varying vec3 entry,eye,phase,front;
      varying vec4 spray;
      void main() {
        float age = time-source.w;
        float seed = fract(float(gl_InstanceID)*.61803);
        float power = motion.w;
        float life = .49+.36*seed;
        float t = age/life;
        gl_Position = vec4(2.,2.,2.,1.);
        if (t>=1. || age<0.) return;
        vec3 wind = vec3(-4.2,-1.8,1.08);
        float drag = 3.2+1.5*seed;
        float distanceFactor = (1.-exp(-drag*age))/drag;
        vec3 centre = source.xyz+wind*age+(motion.xyz-wind)*distanceFactor;
        if (inCockpit(centre,.09)) return;
        vec3 axis = normalize(vec3(motion.x,.34*motion.y,motion.z));
        vec3 tangent = normalize(cross(axis,vec3(0.,1.,0.)));
        mat3 basis = mat3(axis,cross(tangent,axis),tangent);
        vec3 radius = vec3(.32+.58*t,.088+.34*t,.15+.49*t)*sqrt(power);
        vec3 ray = cameraPosition-centre;
        eye = (transpose(basis)*ray)/radius;
        entry = position;
        float sun = pow(max(0.,dot(-normalize(ray),spraySun)),5.);
        float density = power*sqrt(power)*smoothstep(.0,.105,t)*(1.-smoothstep(.28,1.,t));
        spray = vec4(seed,t,density/(1.+3.7*t),sun);
        phase = vec3(seed,fract(seed*19.),fract(seed*41.));
        front = centre+basis*(position*radius);
        gl_Position = projectionMatrix*viewMatrix*vec4(front,1.);
      }`,
    fragmentShader:`
      ${cockpitVolume}
      uniform sampler2D bubbles,foamMap;
      uniform vec3 light;
      varying vec3 entry,eye,phase,front;
      varying vec4 spray;
      uniform vec3 spraySun;
      void main() {
        vec3 ray = normalize(entry-eye);
        vec3 middle = entry-ray*dot(entry,ray);
        float chord = 1.-dot(middle,middle);
        if (chord<=0. || inCockpit(front,.12)) discard;
        float extent = sqrt(chord);
        float t = spray.y;
        vec3 q = middle+phase*7.;
        vec2 st = vec2(q.x+.43*q.z,q.y+.52*q.z)+vec2(-.65,.32)*t;
        vec2 curl = texture2D(bubbles,st*.14+phase.xz).gb-vec2(.5,.38);
        vec2 film = st*vec2(.24,.10)+curl*.14;
        vec2 offset = ray.xy*extent*.073;
        float fine = texture2D(foamMap,film+offset).r;
        float coarse = texture2D(foamMap,film-offset).r;
        float density = smoothstep(.16,.85,.58*fine+.42*coarse+.22*curl.x);
        float optical = spray.z*chord*extent*(.022+.39*density);
        vec3 colour = light*mix(vec3(.65,.80,.86),vec3(1.21,1.23,1.24),density);
        float evening = 1.-smoothstep(.06,.44,spraySun.y);
        colour *= mix(vec3(1.),vec3(1.1,.92,.78),evening*.76);
        colour += light*vec3(1.62,1.24,.86)*spray.w;
        gl_FragColor = vec4(colour,1.-exp(-optical));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry,material);
  mesh.frustumCulled = false;
  mesh.name = 'boat-wind-mist';
  mesh.renderOrder = 5;
  let next = 0;
  return {
    mesh,
    emit(x:number,y:number,z:number,time:number,vx:number,vy:number,vz:number,power:number) {
      source.setXYZW(next,x,y,z,time);
      motion.setXYZW(next,vx,vy,vz,power);
      source.needsUpdate = motion.needsUpdate = true;
      next = (next+1)%capacity;
      geometry.instanceCount = Math.min(capacity,geometry.instanceCount+1);
    },
    clear() { next = geometry.instanceCount = 0; },
    dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); },
  };
}
