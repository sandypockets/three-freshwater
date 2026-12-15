import { MathUtils } from 'three';
import type { Boat } from '../boating/boat';
import { releaseStations } from '../boating/boatEncounter';
import type { PropellerFrame } from '../boating/boatPropeller';
import type { PontoonContact } from './pontoonWake';

const motorBand = 6, channelBand = motorBand+2;
export const sternStations = 10;
export const sternSamples = (channelBand+2)*sternStations;

function propellerLoad(boat:Boat) {
  return boat.throttle>0 ? Math.sqrt(boat.churn)*MathUtils.smoothstep(boat.surge,.45,5.4) : 0;
}

export interface SternSource {
  x:number; y:number; z:number; fx:number; fz:number;
  aft:number; lateral:number; lift:number; load:number;
}

function updateStern(roots:SternSource[], boat:Boat, tubes:PontoonContact, power:number,
  propeller:PropellerFrame | undefined, swell?: (x:number,z:number,time:number)=>number) {
  const cos = Math.cos(boat.heading), sin = Math.sin(boat.heading), speed = boat.surge;
  const thrust = propeller ? propellerLoad(boat) : 0;
  const plane = MathUtils.smoothstep(speed,6,12.4);
  const motorLevel = propeller && thrust && swell ? swell(propeller.hub.x,propeller.hub.z,boat.clock) : 0;
  for (let i=0;i<sternSamples;i++) {
    const root = roots[i];
    root.load = 0;
    const strip = Math.floor(i/sternStations), u = (i%sternStations+.5)/sternStations;
    const index = Math.floor(strip/2), side = strip%2 ? 1 : -1;
    const pulse = .9+.23*Math.sin(boat.clock*23.7+strip*1.22+u*2)+.15*Math.sin(11.4*boat.clock-3.73*strip-5*u);
    const fan = Math.sin(u*Math.PI);
    let x, z, level, aft, lift, lateral, load;
    let fx=cos, fz=sin;
    if (strip<motorBand) {
      const end = tubes.exits[index];
      const localX = end.x+.29-.46*u;
      const rim = end.y+side*(end.z+.057-.049*u-.11*MathUtils.smoothstep(u,.61,1));
      x = boat.position.x+cos*localX-sin*rim;
      z = boat.position.z+sin*localX+cos*rim;
      load = Math.min(1.45,power*pulse*end.w);
      const strength = Math.sqrt(load);
      level = tubes.heights.getComponent(index)+(.006+.048*fan)*strength;
      aft = speed*(.58+.375*u);
      lift = (.67+.81*fan+.24*plane)*strength;
      lateral = side*(1.17-2.36*u)*strength;
    } else if (strip>=channelBand) {
      const channel = strip-channelBand, gap = tubes.channels[channel];
      const sign = Math.sign(gap.y);
      const rim = gap.y+sign*(u*2-1)*gap.z*.88;
      const localX = gap.x+.23-.18*u;
      x = boat.position.x+cos*localX-sin*rim;
      z = boat.position.z+sin*localX+cos*rim;
      load = Math.min(1.4,gap.w*pulse*1.65);
      const strength = Math.sqrt(load);
      const water = (tubes.heights.getComponent(channel)+tubes.heights.getComponent(channel+1))*.5;
      level = water+(.048+.065*fan)*strength;
      aft = speed*(.87+.19*fan+.05*plane);
      lift = (.39+.84*fan+.26*u+.17*plane)*strength;
      lateral = sign*(2.13*u-.56)*strength;
    } else {
      if (!propeller || !thrust) continue;
      const { hub,axis } = propeller;
      fx=axis.x; fz=axis.z;
      const offset = .31-.52*u, rim = side*(.117+.033*fan-.072*u);
      x = hub.x+fx*offset-fz*rim;
      z = hub.z+fz*offset+fx*rim;
      load = Math.min(1.47,1.97*thrust*pulse);
      const strength = Math.sqrt(load);
      level = motorLevel+(.089+.038*fan-.049*u)*strength;
      aft = speed*(.54+.42*u)+thrust*(.73+3.97*u);
      lift = (.54+.81*fan+.27*(1-u))*strength;
      lateral = side*(2.99-3.25*u)*strength;
    }
    root.x = x; root.y = boat.level+level; root.z = z;
    root.fx = fx; root.fz = fz;
    root.aft = aft; root.lateral = lateral;
    root.lift = lift; root.load = load;
  }
}

type Emit = (x:number, y:number, z:number, side:number, back:number, force:number,
  fx:number, fz:number, aft:number, outward:number, lift:number, drag:number, scale:number, width?:number) => void;

export function createPontoonSpray(tubes:PontoonContact, seeds:Float32Array, capacity:number) {
  const roots = Array.from({length:sternSamples},()=>({x:0,y:0,z:0,fx:0,fz:0,aft:0,lateral:0,lift:0,load:0}));
  let debt = 0, cursor = 0;
  function update(boat:Boat, power:number, duration:number, propeller:PropellerFrame | undefined,
    swell:((x:number,z:number,time:number)=>number) | undefined, emit:Emit) {
    const speed = boat.surge;
    const thrust = propeller ? propellerLoad(boat) : 0;
    updateStern(roots,boat,tubes,power,propeller,swell);
    const motorRate = 8850*thrust, sternRate = 5600*power;
    const rate = 14200*power+sternRate+motorRate;
    if (rate<1 || duration<=0 || !tubes.loads.lengthSq()) return;
    const cos = Math.cos(boat.heading), sin = Math.sin(boat.heading);
    debt += rate*duration;
    while (debt>=1) {
      debt--;
      const back = debt/rate;
      const seed = cursor*3;
      const q = seeds[seed], fine = seeds[seed+1], breakup = seeds[seed+2];
      const source = rate*seeds[seed+capacity*3];
      cursor = (cursor+1)%capacity;
      if (source<motorRate+sternRate) {
        const motor = source<motorRate;
        const channel = !motor && source<motorRate+.49*sternRate;
        const band = motor ? motorBand : channel ? channelBand : 0;
        const samples = (band===0 ? motorBand : 2)*sternStations;
        const root = roots[band*sternStations+Math.min(samples-1,Math.floor(q*samples))];
        if (root.load<=.01) continue;
        const scatter = seeds[seed+capacity*3+1]*2-1;
        const seedLift = seeds[seed+capacity*3+2];
        const plume = Math.sqrt(root.load);
        const spray = MathUtils.smoothstep(fine,.58,1);
        const weight = Math.min(1.85,root.load*1.81);
        const offset = scatter*(motor ? .056 : .038);
        const x = root.x-root.fz*offset-boat.velocity.x*back;
        const z = root.z+root.fx*offset-boat.velocity.z*back;
        const y = root.y+(.009+.071*breakup)*plume;
        const lift = root.lift*(.76+.48*seedLift)+spray*(motor ? 1.42 : 1.16)*plume;
        const outward = root.lateral+scatter*plume*(.75+1.46*spray);
        const aft = root.aft*(.84+.27*breakup)+spray*(motor ? .74 : -.28);
        const width = (motor ? .146 : channel ? .118 : .085)*(.68+.68*breakup)*(1-.93*spray);
        emit(x,y,z,offset,back,weight,root.fx,root.fz,aft,outward,lift,
          1.34+.82*fine,1,width);
        continue;
      }
      const side = cursor%2===0 ? -1 : 1;
      const station = (1-q*(.35+.65*q))*(releaseStations-1);
      const base = Math.min(releaseStations-2,Math.floor(station));
      const j = base+(side<0 ? 0 : releaseStations);
      const a = tubes.roots[j], b = tubes.roots[j+1], u = station-base;
      const energy = power*MathUtils.lerp(a.w,b.w,u)*(.93+.23*breakup);
      const weight = Math.sqrt(energy);
      const localX = MathUtils.lerp(a.x,b.x,u);
      const rim = MathUtils.lerp(a.z,b.z,u)+side*breakup*.094;
      const x = boat.position.x+cos*localX-sin*rim-boat.velocity.x*back;
      const z = boat.position.z+sin*localX+cos*rim-boat.velocity.z*back;
      const rising = MathUtils.smoothstep((q*71+breakup*93)%1,.04,.47);
      const y = boat.level+MathUtils.lerp(a.y,b.y,u)+(.028+.061*breakup*rising)*weight;
      const aft = speed*(.51+.25*q+.29*fine);
      const lift = (.82+2.13*fine*fine+(.46-.35*fine)*breakup+.057*speed)*weight*(.36+.64*rising);
      const outward = side*(1.23+2.93*breakup+.52*fine)*weight*(.64+.36*rising);
      emit(x,y,z,rim,back,Math.min(1.75,energy*2.19),cos,sin,aft,outward,lift,.71+2.01*breakup,1.03+.32*(1-fine));
    }
  }
  return { roots, update, reset() { debt = cursor = 0; } };
}
