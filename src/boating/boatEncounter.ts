import { MathUtils } from 'three';
import type { Boat } from './boat';

type Surface = (x:number,z:number,time:number) => number;

export const releaseStations = 32;

export function encounterRate(boat:Boat, surface:Surface, x:number, z:number) {
  const dt = .027;
  const dx = boat.velocity.x*dt, dz = boat.velocity.z*dt;
  const ahead = surface(x+dx,z+dz,boat.clock+dt);
  const behind = surface(x-dx,z-dz,boat.clock-dt);
  return (ahead-behind)/(2*dt);
}

export function chineLoad(boat:Boat, surface:Surface | undefined, x:number, z:number) {
  const dx = x-boat.position.x, dz = z-boat.position.z;
  const vertical = boat.velocity.y+boat.omega.z*dx-boat.omega.x*dz;
  const entry = (surface ? encounterRate(boat,surface,x,z) : 0)-vertical;
  return 1+.68*Math.tanh(entry*.56);
}

export function sprayPressure(station:number) {
  return MathUtils.smoothstep(station,.015,.33)*(1-MathUtils.smoothstep(station,.74,.985));
}

export function chineExit(speed:number, station:number, pressure:number, outwardSpeed:number) {
  const strength = Math.sqrt(pressure);
  const lift = (.96+.057*speed+.19*station)*strength;
  const lateral = (1.41+.89*outwardSpeed+1.86*station)*strength;
  const aft = speed*(.78-.32*station);
  return {lift,lateral,aft};
}

export const sprayWind = {x:-4.2,z:1.08};

export function flightTime(x:number, height:number, z:number, vx:number, lift:number, vz:number,
  drag:number, time:number, surface?:Surface) {
  const apex = lift/9.81;
  if (!surface) return 2*apex;
  let duration = 2*apex;
  for (let i=0; i<2; i++) {
    const travel = (1-Math.exp(-duration*drag))/drag;
    const px = x+sprayWind.x*duration+(vx-sprayWind.x)*travel;
    const pz = z+sprayWind.z*duration+(vz-sprayWind.z)*travel;
    const drop = height-surface(px,pz,time+duration);
    duration = apex+Math.sqrt(Math.max(0,apex*apex+2*drop/9.81));
  }
  return duration;
}
