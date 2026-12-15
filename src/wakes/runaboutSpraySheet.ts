import * as THREE from 'three';
import type { Boat } from '../boating/boat';
import { chineExit, flightTime, releaseStations as stations, sprayPressure, sprayWind } from '../boating/boatEncounter';
import { tubeExit, type PontoonContact } from './pontoonWake';
import { sternSamples, sternStations, type SternSource } from './pontoonSpray';
import { cockpitVolume } from '../boating/runaboutInterior';

const bowStride = stations*2, rows = 48;
const strideMax = bowStride+sternSamples, samples = strideMax*rows;

export function createChineSheet(uniforms: Record<string, THREE.IUniform>) {
  const geometry = new THREE.BufferGeometry();
  function attribute(name:string, size:number) {
    const buffer = new THREE.BufferAttribute(new Float32Array(samples*size),size).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name,buffer);
    return buffer;
  }
  const source = attribute('position',3), launch = attribute('launch',4), sheet = attribute('sheet',4);
  const indices = new THREE.BufferAttribute(new Uint16Array((rows-1)*strideMax*6),1).setUsage(THREE.DynamicDrawUsage);
  geometry.setIndex(indices);
  geometry.setDrawRange(0,0);
  const material = new THREE.ShaderMaterial({
    uniforms, side:THREE.DoubleSide, forceSinglePass:true, transparent:true, depthWrite:false,
    vertexShader:`
      uniform float time;
      uniform bool tubeSpray;
      uniform sampler2D bubbles;
      attribute vec4 sheet,launch;
      varying vec3 filmPoint;
      varying vec4 membrane;
      void main() {
        float age=max(0.,time-launch.w);
        float drag=1.62;
        vec2 wind=vec2(${sprayWind.x},${sprayWind.z});
        filmPoint=position;
        filmPoint.xz+=wind*age+(launch.xz-wind)*(1.-exp(-drag*age))/drag;
        filmPoint.y+=age*(launch.y-4.905*age);
        membrane=vec4(sheet.x,launch.w,age/max(.01,sheet.y),sheet.z);
        if (tubeSpray) {
          bool aft=sheet.x>1.;
          vec2 uv=aft ? vec2(sheet.x*.42,launch.w*.96) : vec2(sheet.x*.86,launch.w*1.09);
          vec2 curl=textureLod(bubbles,uv,0.).gb-vec2(.5,.38);
          float splash=smoothstep(.0,.29,membrane.z)*min(1.,sheet.z);
          if (aft) {
            float rip=textureLod(bubbles,uv*1.41+curl*.11,0.).g-.5;
            float jet=step(7.,sheet.x);
            filmPoint.y+=splash*(.16*curl.x+.076*curl.y+.097*rip);
            filmPoint.xz+=splash*(.092*curl+vec2(rip,curl.y)*.12);
            membrane.w*=1.-(.87-.62*jet)*smoothstep(.105,.28,filmPoint.y-position.y);
          } else {
            filmPoint.y+=splash*(curl.x*.204+curl.y*.096);
            filmPoint.xz+=splash*.09*curl;
          }
        }
        gl_Position=projectionMatrix*viewMatrix*vec4(filmPoint,1.);
      }`,
    fragmentShader:`
      ${cockpitVolume}
      uniform sampler2D foamMap,bubbles;
      uniform vec3 light,spraySun;
      uniform float waterLevel;
      uniform bool tubeSpray;
      varying vec3 filmPoint;
      varying vec4 membrane;
      void main() {
        float station=membrane.x, t=membrane.z;
        if (t>=1. || inCockpit(filmPoint,.018)) discard;
        vec2 uv=vec2(station*2.34,membrane.y*4.6);
        vec2 aerated=filmPoint.xz+vec2(.57,.82)*filmPoint.y;
        float lace=texture2D(foamMap,aerated*.69).r;
        vec2 curl=texture2D(bubbles,uv*.24).gb-vec2(.5,.38);
        float tissue=texture2D(foamMap,uv+curl*.52).r;
        float strands=texture2D(foamMap,uv*vec2(2.8,1.48)+curl*.19).r;
        float density=.27*tissue+.28*strands+.45*lace+.17*curl.x;
        float thickness=texture2D(bubbles,uv*vec2(.43,.27)).g;
        float stretch=length(cross(dFdx(filmPoint),dFdy(filmPoint)));
        float area=abs(dFdx(station)*dFdy(membrane.y)-dFdy(station)*dFdx(membrane.y));
        float cohesion=1.-smoothstep(36.,105.,stretch/max(1.e-9,area));
        float torn=smoothstep(.15+.88*t,.39+.96*t,density+.34*(thickness-.4)+.08*(1.-t));
        float edge=(1.-smoothstep(.14,.72,t))*smoothstep(.14,.86,membrane.w)*cohesion;
        edge*=smoothstep(.04,.28,abs(station))*(1.-smoothstep(.72,.97,abs(station)));
        edge*=smoothstep(.09,.46,lace);
        bool aft=tubeSpray && station>1.;
        if (tubeSpray) {
          float cells=density+.34*(thickness-.43)+.15*(strands-.42);
          torn=smoothstep(.12+.61*t,.37+.82*t,cells+.06);
          edge=(1.-smoothstep(.27,.83,t))*smoothstep(.06,.56,membrane.w)*cohesion;
          edge*=smoothstep(.01,.34,abs(station))*(1.-smoothstep(.87,.99,abs(station)));
          edge*=.29+.71*smoothstep(.12,.63,lace);
          if (aft) {
            float u=fract(station);
            float jet=step(7.,station);
            float vent=smoothstep(.055,.28,u)*(1.-smoothstep(.7,.95,u));
            float crest=smoothstep(.112,.275,filmPoint.y-waterLevel);
            vec2 fold=filmPoint.xz*.71+vec2(.77,-.48)*filmPoint.y+curl*.094;
            float grains=textureLod(foamMap,fold,.42).r;
            float tears=.52*cells+.48*grains+.14*(strands-.49);
            float holes=.13*curl.x+.22*(thickness-.46)+.18*(grains-.5);
            float breakup=.47*t+.31*t*t+.155*crest;
            torn=smoothstep(.316+breakup,.664+breakup,tears+holes+.06*jet);
            edge=vent*cohesion*smoothstep(.02,.72,membrane.w)*(1.-smoothstep(.16,.71,t));
            edge*=(.19+.81*smoothstep(.23,.73,grains))*(1.-.68*crest);
            edge*=1.-smoothstep(.21,.73,t)*smoothstep(.32,.79,1.-grains);
          }
        }
        vec3 facing=normalize(cameraPosition-filmPoint);
        vec3 n=normalize(cross(dFdx(filmPoint),dFdy(filmPoint)));
        float reflection=pow(clamp(1.-abs(dot(n,facing)),0.,1.),3.);
        float sky=smoothstep(-.25,.64,reflect(-facing,n).y);
        float sparkle=pow(max(0.,dot(reflect(-facing,n),spraySun)),46.);
        float back=pow(max(0.,dot(-facing,spraySun)),5.);
        float foam=smoothstep(.27,.74,density+.4*t);
        vec3 veil=mix(vec3(.062,.18,.17),vec3(.48,.63,.71),sky*reflection);
        vec3 lit=mix(veil,vec3(.85,.94,.98)*(.69+.46*strands),foam);
        lit+=vec3(1.,.89,.72)*(back*.58+sparkle*1.75);
        float alpha=(.175+.29*reflection+.49*foam)*edge*torn;
        if (tubeSpray) alpha=(.27+.21*reflection+.47*foam)*edge*torn;
        if (aft) {
          float plume=smoothstep(.24,.64,density+.26*t+.15*thickness);
          float irradiance=.36+.45*strands+.29*lace+.22*plume+.19*n.y+.24*back;
          lit=mix(lit,vec3(.91,.97,.99)*irradiance,.87*plume);
          alpha=(.31+.55*plume)*edge*torn*smoothstep(.035,.27,abs(dot(n,facing)));
        }
        gl_FragColor=vec4(light*lit,alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry,material);
  mesh.name = 'boat-chine-sheet'; mesh.frustumCulled = false; mesh.renderOrder = 3;
  const section = Array.from({length:bowStride},()=>new THREE.Vector4());
  let last = -Infinity, count = 0;
  const expires = new Float64Array(rows);
  function reset() {
    count = 0;
    last = -Infinity;
    geometry.setDrawRange(0,0);
  }
  function fillReleaseRows(steps:number, stride:number, advance:number) {
    const previous = steps*stride;
    for (let row=1;row<steps;row++) expires[row] = Math.max(expires[0],expires[steps]);
    for (let j=0;j<stride;j++) {
      const old = previous+j;
      const dx = source.getX(old)-source.getX(j), dz = source.getZ(old)-source.getZ(j);
      const gap = Math.abs(Math.sqrt(dx*dx+dz*dz)-advance);
      const wet = gap<=.28 && sheet.getW(j)>0 && sheet.getW(old)>0;
      for (let row=1;row<steps;row++) {
        const k = row*stride+j;
        if (!wet) {
          sheet.setW(k,0);
          continue;
        }
        const t = row/steps;
        source.setXYZ(k,source.getX(j)+t*dx,THREE.MathUtils.lerp(source.getY(j),source.getY(old),t),source.getZ(j)+t*dz);
        for (let i=0;i<4;i++) {
          launch.array[4*k+i] = THREE.MathUtils.lerp(launch.array[4*j+i],launch.array[4*old+i],t);
          sheet.array[4*k+i] = THREE.MathUtils.lerp(sheet.array[4*j+i],sheet.array[4*old+i],t);
        }
      }
    }
  }
  return {
    mesh, reset,
    begin() { for (const point of section) point.w = 0; },
    append(x:number, z:number, dx:number, dz:number, start:number, end:number, left:number, right:number, height:number, rise:number) {
      if (Math.abs(start-end)<.0001) return;
      const offset = z<0 ? 0 : stations;
      for (let j=0;j<stations;j++) {
        const s = (j+.5)/stations;
        const t = (s-start)/(end-start);
        if (t<0 || t>1) continue;
        const pressure = sprayPressure(s);
        section[offset+j].set(x+dx*t,height+rise*t,z+dz*t,pressure*THREE.MathUtils.lerp(left,right,t));
      }
    },
    finish(boat:Boat, speeds?:THREE.Vector2, swell?:(x:number,z:number,t:number)=>number, tubes?:PontoonContact, stern?:SternSource[]) {
      const roots = tubes?.roots ?? section;
      const stride = tubes ? strideMax : bowStride;
      const time = uniforms.time.value;
      if (time-last>.56 || time<last) reset();
      if (time-last<.009 || !roots.some(p=>p.w>0)) return;
      if (time-last>(tubes ? .16 : .096)) count=0;
      const elapsed = time-last;
      const steps = tubes && count ? Math.max(1,Math.round(elapsed*96)) : 1;
      last=time;
      while (count>1 && expires[count-2]<time) count--;
      count=Math.min(rows,count+steps);
      expires.copyWithin(steps,0,count-steps);
      expires[0]=time;
      const cos = Math.cos(boat.heading), sin = Math.sin(boat.heading);
      for (const buffer of [source,launch,sheet]) {
        const n = stride*buffer.itemSize;
        buffer.array.copyWithin(n*steps,0,(count-steps)*n);
        buffer.clearUpdateRanges();
        buffer.addUpdateRange(0,n*count);
        buffer.needsUpdate=true;
      }
      const speed = boat.surge;
      for (let j=0;j<bowStride;j++) {
        const point = roots[j], side = j<stations ? -1 : 1;
        const s = (j%stations+.5)/stations;
        const outward = side<0 ? speeds?.x : speeds?.y;
        const rim = point.z;
        const x = boat.position.x+cos*point.x-sin*rim;
        const z = boat.position.z+sin*point.x+cos*rim;
        const y = boat.level+point.y+(tubes ? -.011 : .026);
        const weight = Math.min(1.56,point.w*uniforms.power.value);
        const jet = tubes ? tubeExit(speed,s,weight) : chineExit(speed,s,weight,outward ?? 2);
        const aft = jet.aft;
        const lateral = side*jet.lateral;
        const lift = jet.lift;
        const vx = boat.velocity.x-cos*aft-sin*lateral, vz = boat.velocity.z-sin*aft+cos*lateral;
        const duration = flightTime(x,y-boat.level,z,vx,lift,vz,1.62,boat.clock,swell);
        expires[0] = Math.max(expires[0],time+duration);
        source.setXYZ(j,x,y,z);
        launch.setXYZW(j,vx,lift,vz,time);
        sheet.setXYZW(j,s*side,duration,weight,point.w);
      }
      if (stern) {
        for (let sample=0;sample<stern.length;sample++) {
          const j = bowStride+sample;
          const {x,y,z,fx,fz,aft,lateral,lift,load} = stern[sample];
          sheet.setW(j,0);
          if (load<=.01) continue;
          const vx = boat.velocity.x-fx*aft-fz*lateral;
          const vz = boat.velocity.z-fz*aft+fx*lateral;
          const flight = flightTime(x,y-boat.level,z,vx,lift,vz,1.62,boat.clock,swell);
          expires[0] = Math.max(expires[0],time+flight);
          launch.setXYZW(j,vx,lift,vz,time);
          source.setXYZ(j,x,y,z);
          sheet.setXYZW(j,1+(sample+.5)/sternStations,flight,load,load);
        }
      }
      if (steps>1) fillReleaseRows(steps,stride,speed*elapsed);
      let drawn=0;
      for (let k=0;k<(count-1)*stride;k++) {
        const j = k%stride;
        if (j<bowStride ? (j+1)%stations===0 : (j+1-bowStride)%sternStations===0) continue;
        const b = k+stride;
        if (Math.min(sheet.getW(k),sheet.getW(b),sheet.getW(k+1),sheet.getW(b+1))<=0) continue;
        const dx = source.getX(b)-source.getX(k), dz = source.getZ(b)-source.getZ(k);
        const separation = Math.sqrt(dx*dx+dz*dz);
        const elapsed = launch.getW(k)-launch.getW(b);
        if (separation>speed*elapsed+.28 || separation<speed*elapsed-.28) continue;
        indices.array[drawn++]=k; indices.array[drawn++]=b; indices.array[drawn++]=k+1;
        indices.array[drawn++]=k+1; indices.array[drawn++]=b; indices.array[drawn++]=b+1;
      }
      indices.clearUpdateRanges();
      if (drawn) {
        indices.addUpdateRange(0,drawn);
        indices.needsUpdate = true;
      }
      geometry.setDrawRange(0,drawn);
    },
    dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); },
  };
}
