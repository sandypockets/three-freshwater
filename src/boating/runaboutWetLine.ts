import * as THREE from 'three';
import type { Boat } from './boat';
import { chineLoad } from './boatEncounter';

const lines = 29, stern = -4, step = .25;
const levels = Array.from({length:lines},()=>new THREE.Vector4());
export const wetLineUniforms = {
  hullFilm:{value:levels}, wetTime:{value:0}, followWater:{value:false},
};

const point = new THREE.Vector3(), up = new THREE.Vector3();
const inverse = new THREE.Quaternion();

export function resetWetLine() {
  wetLineUniforms.followWater.value = false;
}

export function trackWetLine(boat:Boat, surface?:(x:number,z:number,t:number)=>number) {
  if (boat.spec.id!=='runabout' || !surface) return resetWetLine();
  const elapsed = boat.clock-wetLineUniforms.wetTime.value;
  const reset = !wetLineUniforms.followWater.value || elapsed<0 || elapsed>.25;
  wetLineUniforms.followWater.value = true;
  wetLineUniforms.wetTime.value = boat.clock;
  up.set(0,1,0).applyQuaternion(inverse.copy(boat.orientation).invert());
  for (let i=0;i<lines;i++) {
    const x = stern+i*step, sample = levels[i];
    const half = x< -2.75 ? .17 : .94*(1-THREE.MathUtils.smoothstep(x,.66,3.22));
    for (let side=0;side<2;side++) {
      const z = side ? half : -half;
      boat.point(point.set(x,0,z),point);
      const water = boat.level+surface(point.x,point.z,boat.clock);
      const h = (water-point.y)/Math.max(.4,up.y);
      const load = chineLoad(boat,surface,point.x,point.z);
      const spray = boat.spray*load*(1-THREE.MathUtils.smoothstep(x,.19,2.33));
      const crest = h+spray*.11;
      const film = reset ? crest : sample.getComponent(2+side);
      sample.setComponent(side,crest);
      sample.setComponent(side+2,Math.max(crest+spray*.14,THREE.MathUtils.damp(film,crest,1.35,elapsed)));
    }
  }
}

export const wetLineShader = `
  uniform vec4 hullFilm[${lines}];
  uniform bool followWater;
  uniform float wetTime;
  vec3 waterContact(vec3 world,float height) {
    if (!followWater || !cockpitActive) return vec3(1.-smoothstep(.035,.24,height),0.,0.);
    vec3 local=(cockpitLocal*vec4(world,1.)).xyz;
    float station=clamp((local.x-(${stern}.))/${step},0.,${lines-1}.-.001);
    int i=int(station);
    vec4 levels=mix(hullFilm[i],hullFilm[i+1],fract(station));
    vec2 surface=mix(levels.xz,levels.yw,smoothstep(-.18,.18,local.z));
    float x=local.x+local.y*.32;
    float veins=sin(x*51.+sin(x*27.))+.6*sin(x*117.+local.y*14.);
    float wash=sin(wetTime*8.+x*13.+veins*.3)+.58*sin(x*22.-wetTime*5.8);
    float edge=local.y-surface.x-wash*.014;
    float film=local.y-surface.y-veins*.018;
    float shimmer=pow(.5+.5*cos(local.y*42.+wash*1.9+x*5.),4.)*(1.-smoothstep(.015,.32,abs(edge)));
    return vec3(1.-smoothstep(.01,.13,edge),1.-smoothstep(.012,.18,film),shimmer);
  }
`;
