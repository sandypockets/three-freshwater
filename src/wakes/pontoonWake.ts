import * as THREE from 'three';
import type { Boat } from '../boating/boat';
import type { PropellerFrame } from '../boating/boatPropeller';
import type { BoatMeta } from '../boating/boatAsset';
import { chineLoad, releaseStations } from '../boating/boatEncounter';

type Tube = NonNullable<BoatMeta['tubes']>[number];
type Surface = (x:number, z:number, time:number) => number;

export function pontoonDivergence(speed:number) {
  return .15+.11*THREE.MathUtils.smoothstep(Math.abs(speed),4,12);
}

function rimAt(ring:THREE.Vector2[], x:number, side:number) {
  let i = side<0 ? 0 : ring.length-1;
  while (i-side>=0 && i-side<ring.length) {
    const a = ring[i], b = ring[i-side];
    if (b.x<=a.x) break;
    if (b.x>=x) return THREE.MathUtils.lerp(a.y,b.y,THREE.MathUtils.clamp((x-a.x)/(b.x-a.x),0,1));
    i -= side;
  }
  return ring[i].y;
}

export function tubeExit(speed:number, station:number, pressure:number) {
  const strength = Math.sqrt(pressure);
  return {
    aft:speed*(.68+.098*station),
    lateral:(1.54+1.14*station+.078*speed)*strength,
    lift:(1.71+.56*station+.041*speed)*strength,
  };
}

export function createPontoonContact() {
  const sections = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
  const exits = Array.from({length:3},()=>new THREE.Vector4(0,0,0,0));
  const channels = [new THREE.Vector4(0,0,0,0),new THREE.Vector4(0,0,0,0)];
  const heights = new THREE.Vector3();
  const loads = new THREE.Vector3();
  const speed = { value:0 };
  const divergence = { value:0 };
  const outboard = new THREE.Vector4(0,0,0,0);
  const thrust = { value:0 };
  let active = false;
  const roots = Array.from({length:releaseStations*2},()=>new THREE.Vector4(0,0,0,0));
  function clear() {
    active = false;
    loads.set(0,0,0);
    heights.set(0,0,0);
    speed.value = divergence.value = thrust.value = 0;
    outboard.set(0,0,0,0);
    for (const p of roots) p.w = 0;
    for (const end of exits) end.w = 0;
    for (const channel of channels) channel.w = 0;
  }
  return {
    sections, exits, channels, heights, loads, speed, roots, divergence, thrust, outboard, clear,
    get active() { return active; },
    begin(boat:Boat, tubes?:BoatMeta['tubes']) {
      if (active) clear();
      if (boat.spec.id!=='pontoon' || !tubes?.length) return;
      active = true;
      speed.value = boat.surge;
      divergence.value = pontoonDivergence(boat.surge);
      for (const tube of tubes) sections[1-Math.sign(tube.y)].set(0,0,-tube.y,0);
    },
    drive(boat:Boat, propeller?:PropellerFrame) {
      if (!active || !propeller) return;
      const { hub,axis } = propeller;
      outboard.set(hub.x,hub.z,axis.x,axis.z);
      thrust.value = Math.sign(boat.throttle)*Math.sqrt(boat.churn);
      const head = THREE.MathUtils.smoothstep(speed.value,2.1,10);
      for (let i=0;i<2;i++) {
        const a = exits[i], b = exits[i+1];
        const left = a.y+a.z, right = b.y-b.z;
        const width = (right-left)*.5;
        const pressure = head*Math.sqrt(a.w*b.w)*THREE.MathUtils.clamp(.16/Math.max(.08,width),.45,1.12);
        channels[i].set((a.x+b.x)*.5,(left+right)*.5,width,pressure);
      }
    },
    touch(boat:Boat, tube:Tube, bow:number, stern:number, ring:THREE.Vector2[], drift:number, swell?:Surface) {
      const index = 1-Math.sign(tube.y);
      let left = Infinity, right = -Infinity;
      for (const p of ring) {
        left = Math.min(left,p.y);
        right = Math.max(right,p.y);
      }
      const centre = (left+right)*.5, radius = (right-left)*.5;
      sections[index].set(bow,stern,centre,radius);
      const x = speed.value<0 ? stern : bow-.34;
      const cos = Math.cos(boat.heading), sin = Math.sin(boat.heading);
      const impact = chineLoad(boat,swell,boat.position.x+x*cos-centre*sin,boat.position.z+x*sin+centre*cos);
      const sideSign = index-1;
      const side = sideSign*(drift-boat.omega.y*x);
      const wet = THREE.MathUtils.smoothstep(radius,.04,tube.profile[0][3]*.95);
      const pressure = (1+.39*Math.tanh(side*.61))*(.45+.55*impact);
      const load = wet*THREE.MathUtils.clamp(pressure,.32,1.55);
      loads.setComponent(index,load);
      if (speed.value>0) {
        const port = ring[0], starboard = ring[ring.length-1];
        const aft = (port.x+starboard.x)*.5, z = (port.y+starboard.y)*.5, half = (starboard.y-port.y)*.5;
        const px = boat.position.x+aft*cos-z*sin, pz = boat.position.z+aft*sin+z*cos;
        heights.setComponent(index,swell?.(px,pz,boat.clock) ?? 0);
        const wash = chineLoad(boat,swell,px,pz);
        const immersed = THREE.MathUtils.smoothstep(half,.04,tube.profile[0][3]*.95);
        const slip = Math.tanh((drift-boat.omega.y*aft)*.64);
        exits[index].set(aft,z,half,immersed*(.56+.44*wash)*(1+.32*sideSign*slip));
      }
      if (index===1 || speed.value<=3 || load<=0) return;
      const offset = index===0 ? 0 : releaseStations;
      for (let j=0;j<releaseStations;j++) {
        const t = (j+.5)/releaseStations, aft = .08+(1-t)*2.74;
        const localX = bow-aft;
        const strake = .055*THREE.MathUtils.clamp((2.75-localX)/.35,0,1);
        const localZ = rimAt(ring,localX,sideSign)+sideSign*(.005+strake);
        const px = boat.position.x+cos*localX-sin*localZ, pz = boat.position.z+sin*localX+cos*localZ;
        const h = swell?.(px,pz,boat.clock) ?? 0;
        const pulse = .96+.19*Math.sin(px*3.16+pz*2.67-3.6*boat.clock)+.13*Math.sin(px*7.49-pz*3.84);
        const energy = load*pulse*(.43+.70*t)*THREE.MathUtils.smoothstep(aft,.08,.47);
        const height = h+.016*t*Math.sqrt(energy);
        roots[offset+j].set(localX,height,localZ,energy);
      }
    },
  };
}

export type PontoonContact = ReturnType<typeof createPontoonContact>;

export const pontoonOcclusion = `
  uniform vec4 wetTubes[3], washFrame;
  float pontoonShade(vec2 p) {
    vec2 arm = p-riverHull.xy;
    vec2 local = vec2(dot(arm,riverHull.zw),dot(arm,vec2(-riverHull.w,riverHull.z)));
    float shade = 0.;
    for (int i=0;i<3;i++) {
      vec4 tube = wetTubes[i];
      float radius = tube.w*smoothstep(-.12,.83,tube.x-local.x);
      float end = max(tube.y-local.x,local.x-tube.x);
      float clearance = length(max(vec2(end,abs(local.y-tube.z)-radius),0.));
      shade = max(shade,smoothstep(.0,.15,tube.w)*(1.-smoothstep(.0,.53,clearance)));
    }
    vec2 leg = p-washFrame.xy-.095*washFrame.zw;
    float motor = length(leg-.39*washFrame.zw*dot(leg,washFrame.zw));
    return max(shade,1.-smoothstep(.036,.42,motor));
  }
`;

export function createPontoonField(contact:PontoonContact, uniforms:Record<string,THREE.IUniform>) {
  const geometry = new THREE.PlaneGeometry(11,10);
  const material = new THREE.ShaderMaterial({
    uniforms:{
      time:uniforms.time, bubbles:uniforms.bubbles,
      outboard:{value:contact.outboard}, thrust:contact.thrust, channels:{value:contact.channels},
      tubes:{value:contact.sections}, tubeExits:{value:contact.exits}, tubeLoad:{value:contact.loads}, speed:contact.speed, divergence:contact.divergence,
    },
    side:THREE.DoubleSide, forceSinglePass:true, depthTest:false, depthWrite:false, transparent:true,
    blending:THREE.CustomBlending, blendSrc:THREE.OneFactor, blendDst:THREE.OneFactor,
    vertexShader:`
      varying vec2 local, water;
      void main() {
        local = position.xy;
        vec4 p = modelMatrix*vec4(local.x,0.,local.y,1.);
        water = p.xz;
        gl_Position = projectionMatrix*viewMatrix*p;
      }`,
    fragmentShader:`
      varying vec2 local, water;
      uniform sampler2D bubbles;
      uniform vec4 tubes[3], tubeExits[3];
      uniform vec3 tubeLoad;
      uniform vec4 outboard, channels[2];
      uniform float time, speed, divergence, thrust;
      float bell(float x) { return exp(-x*x); }
      vec4 motorWash() {
        vec2 arm = water-outboard.xy;
        float along = -dot(arm,outboard.zw);
        float side = dot(arm,vec2(-outboard.w,outboard.z));
        float drive = smoothstep(.21,7.4,abs(speed));
        float load = abs(thrust);
        float push = thrust<0. ? -1. : 1.;
        float run = along*push;
        vec2 stream = vec2(run-time*(1.26+load),side);
        vec2 swell = texture2D(bubbles,stream*vec2(.18,.29)).gb-vec2(.5,.38);
        float grain = texture2D(bubbles,stream*.42+swell*.16).g;
        float tear = smoothstep(.09,.82,grain+.58*swell.x);
        float rim = .082+.147*smoothstep(-.37,.27,along)+.054*swell.x;
        float contact = min(1.,drive*.38+load*.91)*bell((along+.16)/.36);
        float surge = contact*bell((abs(side)-rim)/.134);
        float crest = .061+.093*tear;
        float vent = max(thrust,0.)*bell((along-.022)/.32)*bell((side-.033*swell.x)/.165);
        surge += vent*(.9+.67*tear)*(1.-.94*smoothstep(.47,4.8,speed));
        float crawl = thrust<0. ? 1. : 1.-smoothstep(.23,3.6,speed);
        float width = .214+.297*max(0.,run);
        float split = thrust<0. ? smoothstep(.08,.68,run)*.41 : 0.;
        float plume = crawl*load*bell((abs(side)-split+swell.x*.15)/width);
        plume *= smoothstep(-.23,.16,run)*(1.-smoothstep(.36,1.26,run));
        float foam = surge*(1.29+1.58*tear)+plume*(.51+1.42*tear);
        return vec4(crest*surge+plume*(.039+.075*swell.x),foam,.87*surge+plume,.93*surge+.65*plume);
      }
      vec4 tunnelFlow(vec4 gap, vec2 grain, float surge) {
        float run = gap.x-local.x;
        float gate = smoothstep(-1.18,-.13,run)*(1.-smoothstep(.41,1.93,run));
        float spread = max(0.,run+.25);
        float width = gap.z+.069*spread;
        float side = (local.y-gap.y)*sign(gap.y)-spread*(.106+.059*surge);
        float stream = (side+.066*grain.x+.04*grain.y)/max(.06,width);
        float pressure = gap.w*gate;
        float face = bell(stream*.87);
        float roll = bell((stream-.49-.62*grain.y)/.58);
        float boil = smoothstep(-.26,.32,grain.x+.61*grain.y+.71*surge);
        float head = smoothstep(-.36,.46,run);
        float height = face*(.083+.051*grain.x)+roll*head*(.046+.083*boil);
        float foam = face*(.82+1.41*boil)+roll*(.57+1.31*boil);
        return pressure*vec4(height,foam,face+.46*roll,face+.72*roll);
      }
      vec4 transom(vec4 end, vec2 grain, float surge) {
        float behind = end.x-local.x;
        float release = end.w*smoothstep(.36,7.6,speed);
        if (behind<-.49 || behind>1.76 || release<=0.) return vec4(0.);
        float span = abs(local.y-end.y-.052*surge);
        float join = smoothstep(.13,1.57,behind+.18*surge);
        float neck = end.z*(1.-.72*join);
        float width = .073+.069*join;
        float curl = bell((span-neck-grain.x*.073)/width);
        float opening = smoothstep(-.49,.01,behind)*(1.-smoothstep(.49,1.76,behind));
        float lip = release*opening*curl;
        float fold = smoothstep(-.33,.28,grain.x+.42*grain.y+surge*.61);
        float eddy = release*opening*bell((behind-.23)/.71)*bell(span/.204);
        float recovery = release*opening*bell((behind-1.12+.31*surge)/.38)*bell(span/.23);
        float height = lip*(.014+.034*fold)-eddy*.077+recovery*(.027+.052*grain.x);
        float foam = lip*(.32+1.24*fold)+recovery*(.31+.81*fold);
        float air = .54*lip+.39*recovery+.06*eddy;
        return vec4(height,foam,air,.64*foam);
      }
      void main() {
        int i = local.y < .5*(tubes[0].z+tubes[1].z) ? 0 : local.y > .5*(tubes[1].z+tubes[2].z) ? 2 : 1;
        vec4 tube = tubes[i];
        float power = tubeLoad[i]*smoothstep(.18,7.2,abs(speed));
        vec4 motor = vec4(0.);
        if (local.x< -2.15 && abs(local.y)<1.84 && dot(outboard.zw,outboard.zw)>.5) motor = motorWash();
        float run = tube.x-tube.y;
        float aft = speed<0. ? local.x-tube.y : tube.x-local.x;
        float reach = 1.-smoothstep(run-.31,run+1.38,aft);
        if (power<=0. || aft<-.47 || aft>run+1.84) {
          gl_FragColor = motor;
          return;
        }
        float age = max(0.,aft)/max(1.4,abs(speed));
        float span = abs(local.y-tube.z);
        float outside = smoothstep(.03,.17,abs(local.y)-abs(tube.z))*step(.5,abs(tube.z));
        float radius = tube.w*sqrt(smoothstep(-.14,speed<0. ? .12 : .49,aft));
        float edge = span-radius;
        float gate = smoothstep(-.33,.19,aft)*smoothstep(-.18,-.02,edge);
        float outward = divergence*max(0.,aft-.12);
        float width = .16+.27*sqrt(age);
        if (edge>outward+width*3.5) { gl_FragColor=motor; return; }
        vec2 course = vec2(.07,-.035)*time;
        float surge = texture2D(bubbles,water*.083+course*.41).g-.5;
        vec2 grain = texture2D(bubbles,water*.26+course+surge*.16).gb-vec2(.5,.38);
        float pulse = .91+.33*surge+.24*grain.x;
        float shoulder = outward*(1.+.19*surge)+.045+grain.x*.095;
        float crossWave = (edge-shoulder)/width;
        float folding = bell(crossWave*mix(.98,1.41,smoothstep(-.32,.55,crossWave)));
        float trough = bell((crossWave+1.64)*.96);
        float entry = bell((aft-.43)/.59);
        float lip = bell((edge-.014)/.164);
        float bow = power*gate*pulse;
        float cap = bow*outside*folding*exp(-age*.92);
        float pressure = gate*outside*power*exp(-age*1.17);
        float turn = smoothstep(-.08,1.04,aft);
        float inner = bell((edge-.026-.147*turn-.056*grain.x)/(.105+.095*turn));
        float channel = bow*(1.-outside)*inner*exp(-age*3.6);
        float wrap = bow*bell((aft-.18)/.37)*bell((edge-.046)/.14);
        float contact = bow*lip*(.013+.016*entry+.031*outside*exp(-age*2.1));
        float height = contact+.084*cap-.019*pressure*trough+.046*channel+.021*wrap;
        float turbulence = smoothstep(.3,.75,.53+.64*grain.x+.45*surge+.26*grain.y);
        float curl = smoothstep(.025,.39,aft)*(.62+.78*turbulence);
        float seam = bell((edge-.075)/(.14+.135*turn));
        float slip = bow*outside*seam*exp(-age*1.14);
        float foam = curl*(cap*1.72+channel*1.48+bow*lip*.37+slip*1.12);
        foam += wrap*(.46+1.79*turbulence);
        float air = bow*.42*lip+.38*channel+.58*cap+.32*wrap+.31*slip;
        height += min(foam,2.)*(.037*grain.x+.018*grain.y);
        float slipway = smoothstep(run-.58,run-.01,aft)*bell(edge/.24)*step(0.,speed);
        float separation = smoothstep(run-.58,run+.32,aft)*step(0.,speed);
        gl_FragColor = motor+vec4(height*(1.-.54*slipway),foam,air,.56*foam+.28*cap)*reach*(1.-separation);
        if (speed>0. && aft>run-1.4) {
          vec4 release = transom(tubeExits[i],grain,surge)+tunnelFlow(channels[local.y<0. ? 0 : 1],grain,surge);
          float available = max(.02,.136-gl_FragColor.r);
          release.r = min(0.,release.r)+available*tanh(max(0.,release.r)/available);
          gl_FragColor += release;
        }
      }`,
  });
  const mesh = new THREE.Mesh(geometry,material);
  mesh.name = 'pontoon-tube-pressure';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  return mesh;
}
