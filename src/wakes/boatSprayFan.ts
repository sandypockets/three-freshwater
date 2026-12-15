import { displacementSampling } from './boatDisplacement';
import { cockpitVolume } from '../boating/runaboutInterior';
import * as THREE from 'three';
import { chineExit, flightTime, sprayPressure, sprayWind } from '../boating/boatEncounter';
import type { PropellerFrame } from '../boating/boatPropeller';
import { createPontoonSpray } from './pontoonSpray';
import type { PontoonContact } from './pontoonWake';
import type { Boat } from '../boating/boat';
import { createBoatMist } from './boatMist';
import { createChineSheet } from './runaboutSpraySheet';

export function createSprayFan(contact: THREE.Mesh, uniforms: Record<string, THREE.IUniform>, tubes:PontoonContact) {
  const capacity = 65536, tubeCapacity = capacity/2;
  let tubeOrder:THREE.BufferAttribute | null = null;
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const launch = new THREE.BufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const drift = new THREE.BufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const arc = new THREE.BufferAttribute(new Float32Array(capacity * 4),4).setUsage(THREE.DynamicDrawUsage);
  const seeds = new Float32Array(capacity * 3);
  let state = 17881;
  for (let i = 0; i < seeds.length; i++) {
    state = (Math.imul(state,1664525) + 1013904223) >>> 0;
    seeds[i] = state / 4294967296;
  }
  geometry.setAttribute('position',position).setAttribute('launch',launch).setAttribute('arc',arc).setAttribute('drift',drift).setAttribute('seeds',new THREE.BufferAttribute(seeds,3));
  geometry.setDrawRange(0,0);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...uniforms, tubeSpray:{value:false}, waterLevel:{value:0}, power: { value: 0 }, pixels: { value: 1 },
      displacement:{value:null}, shortWaves:{value:null}, displacementCentre:{value:new THREE.Vector2()}, hasWake:{value:false},
    },
    transparent: true, depthWrite: false,
    vertexShader: `
      ${cockpitVolume}
      ${displacementSampling}
      uniform bool hasWake;
      attribute vec4 launch;
      attribute vec4 drift;
      attribute vec4 arc;
      attribute vec3 seeds;
      uniform float time,pixels,waterLevel;
      uniform bool tubeSpray;
      uniform vec3 spraySun;
      varying float flare, separated;
      varying vec3 clump;
      #ifdef IMPACT
        uniform float pixelsPerMetre;
        varying vec2 landing;
      #endif
      varying vec4 plume;
      varying vec2 axis;
      void main(){
        float age = time-launch.w;
        float push = drift.z;
        float lift = arc.x;
        float drag = arc.y;
        float flight = arc.z;
        vec2 initial = drift.xy;
        vec2 wind = vec2(${sprayWind.x},${sprayWind.z});
        if (hasWake && age>=lift/9.81-.12 && age<flight+.5 && push>0.) {
          float apex = lift/9.81;
          for (int i=0;i<2;i++) {
            vec2 landingPoint = position.xz+wind*flight+(initial-wind)*(1.-exp(-drag*flight))/drag;
            float crest = displacedWater(landingPoint).r;
            crest += 1.12*pow(max(0.,crest),2.);
            float fall = max(0.,arc.z-apex);
            flight = apex+sqrt(max(0.,fall*fall-crest*(2./9.81)));
          }
        }
        float t = age/max(.001,flight);
        #ifdef IMPACT
          float since = age-flight;
          bool expired = since < 0. || since >= .31;
          age = flight;
        #else
          bool expired = t>=1. || t<0.;
        #endif
        if (expired || push<=0.) {
          gl_Position = vec4(2.,2.,2.,1.);
          gl_PointSize = 1.;
          return;
        }
        float response = exp(-age*drag);
        vec2 horizontal = wind*age+(initial-wind)*(1.-response)/drag;
        vec3 at = position;
        at.xz += horizontal;
        at.y += age*(lift-4.905*age);
        if (inCockpit(at,.07)) { gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=1.; return; }
        #ifdef IMPACT
          float radius = .072+.84*since;
          at.xz += (wind+(initial-wind)*response)*since*.14;
          landing = vec2(since/.31,push*(.42+.58*seeds.y));
          gl_PointSize = max(1.,2.*radius*pixelsPerMetre);
          gl_Position = projectionMatrix*viewMatrix*vec4(at,1.);
        #else
        vec4 eye = viewMatrix*vec4(at,1.);
        vec3 velocity = vec3(0.,lift-9.81*age,0.);
        velocity.xz = mix(wind,initial,response);
        vec3 relativeVelocity = velocity-vec3(launch.y,0.,launch.z);
        vec2 flow = (mat3(viewMatrix)*relativeVelocity).xy;
        axis = normalize(flow+vec2(.0001)); axis.y *= -1.;
        float mist = smoothstep(.85,.99,seeds.z);
        float shimmer = pow(max(0.,dot(spraySun,normalize(at-cameraPosition))),6.);
        flare = (.08+.86*seeds.y)*(1.+2.4*shimmer);
        float size = (.007+.012*seeds.z+.004*t+mist*(.026+.034*t))*sqrt(push);
        size += min(.041,length(flow)*.0023)*(1.-mist);
        separated = 0.;
        clump = vec3(0.);
        if (drift.w>0.) {
          float high = smoothstep(.064,.197,at.y-waterLevel);
          float breakup = max(high,smoothstep(.035,.142,at.y-position.y));
          float thickness = (1.-breakup)*(1.-.79*smoothstep(.04,.81,t));
          float drop = .0014+.0031*seeds.x+min(.009,length(flow)*.0015);
          size = drop+.61*drift.w*thickness*sqrt(push);
          clump = vec3(smoothstep(.007,.028,size),.31+.38*seeds.z+.53*shimmer+.49*high,t);
        } else if (tubeSpray) {
          mist = smoothstep(.34,.97,seeds.z);
          float drop = .0035+.0047*seeds.x+.00085*length(flow);
          float spread = mix(.075,.012,smoothstep(.073,.54,t))*(1.-.59*seeds.y);
          float breakup = smoothstep(1.35,1.75,arc.w);
          float inner = 1.-smoothstep(.71,.9,abs(launch.x));
          separated = max(inner,breakup)*smoothstep(.018,.149,at.y-position.y);
          spread *= (1.-.34*max(inner,breakup))*(1.-.8*separated);
          size = (drop*(1.-.26*breakup)+mist*spread)*sqrt(push);
          flare *= .51+.49*seeds.y;
        }
        float diameter = pixels*size*arc.w/max(.08,-eye.z);
        gl_PointSize = clamp(diameter,1.,42.);
        plume = vec4(smoothstep(.0,.1,t)*(1.-smoothstep(.85,1.,t))*push*min(1.,diameter*diameter),seeds);
        gl_Position = projectionMatrix*eye;
        #endif
      }`,
    fragmentShader: `
      uniform sampler2D foamMap;
      uniform bool tubeSpray;
      uniform vec3 light;
      varying float flare, separated;
      varying vec3 clump;
      varying vec4 plume;
      varying vec2 axis;
      void main(){
        vec2 q = gl_PointCoord*2.-1.;
        vec2 along = vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x)));
        if (clump.y>0.) {
          float weight = clump.x;
          vec2 local = along*vec2(1.,mix(2.13,1.32,weight));
          float rim = dot(local,local);
          if (rim>1.) discard;
          vec2 shear = local*vec2(.059,.096);
          float tear = textureLod(foamMap,plume.wz+shear,1.).r;
          float spray = textureLod(foamMap,plume.yw+shear*2.43+clump.z*.036,.45).r;
          float grains = .42*tear+.58*spray;
          float roll = 1.-smoothstep(.06,1.,rim);
          float fleck = smoothstep(.38,.76,grains+.082*roll);
          float alpha = plume.x*roll*mix(.37,.052+.71*fleck*fleck,weight);
          if (alpha<.004) discard;
          float lightness = (.24+1.42*grains-.32*q.y)*clump.y;
          vec3 colour = mix(vec3(.36,.58,.67),vec3(1.,.99,.965),mix(.87,fleck,weight));
          gl_FragColor = vec4(light*colour*lightness,min(.91,alpha));
          #include <colorspace_fragment>
          return;
        }
        float mist = tubeSpray ? smoothstep(.34,.97,plume.w) : smoothstep(.85,.99,plume.w);
        float aspect = mix(4.3+2.3*plume.w,1.7+1.1*separated,mist);
        vec2 p = along*vec2(1.,aspect);
        float edge = 1.-smoothstep(.04,1.,dot(p,p));
        float froth = texture2D(foamMap,plume.yw+p*.18).r;
        edge *= mix(1.,smoothstep(.1,.89,froth),mist);
        float alpha = edge*plume.x*mix(.19+.46*froth,.032+.139*froth,mist);
        if (tubeSpray) {
          if (dot(q,q)>=1. || abs(p.y)>=1.52) discard;
          vec2 spray = p*vec2(.84,.66);
          float beads = textureLod(foamMap,plume.wy+spray*.073,0.).r;
          float grains = textureLod(foamMap,plume.yz+spray*vec2(.16,.25),0.).r;
          float strands = smoothstep(.34,.72,.44*beads+.56*grains+.23*(froth-.5));
          float taper = (1.-smoothstep(.0,.99,dot(q,q)))*(1.-smoothstep(.1,1.,abs(spray.y)));
          float sheet = taper*(.041+.76*strands)*(.46+.54*froth);
          alpha = plume.x*mix(edge*(.18+.45*froth),sheet*(.39+.38*grains),mist);
          alpha *= (1.-.35*plume.z)*(1.-.29*separated);
        }
        if(alpha<.004) discard;
        gl_FragColor=vec4(light*(mix(vec3(.53,.68,.73),vec3(1.,1.,.98),froth)+flare*.64),min(.82,alpha));
        #include <colorspace_fragment>
      }`,
  });
  const impacts = new THREE.Points(geometry,new THREE.ShaderMaterial({
    uniforms: { ...material.uniforms, pixelsPerMetre:{value:1} },
    defines: { IMPACT: 1 },
    depthTest:false, depthWrite:false, transparent:true,
    blending:THREE.CustomBlending, blendSrc:THREE.OneFactor, blendDst:THREE.OneFactor,
    vertexShader:material.vertexShader,
    fragmentShader:`
      varying vec2 landing;
      void main() {
        float r = length(gl_PointCoord*2.-1.);
        float age = landing.x;
        float weight = landing.y*(1.-smoothstep(.02,.95,age))*smoothstep(0.,.08,age);
        float core = exp(-r*r*5.);
        float ring = exp(-38.*(r-.64)*(r-.64));
        float foam = (.042*core+.013*ring)*weight;
        gl_FragColor = vec4((ring-.83*core)*weight*.00148,foam,foam*.72,foam*.39);
      }`,
  }));
  impacts.name = 'boat-spray-landings';
  impacts.frustumCulled = false;
  const mesh = new THREE.Points(geometry,material);
  mesh.frustumCulled = false; mesh.name = 'boat-breaking-spray'; mesh.renderOrder = 4;
  const sheet = createChineSheet(material.uniforms);
  const mist = createBoatMist(material.uniforms);
  mesh.add(sheet.mesh,mist.mesh);
  const tubeSpray = createPontoonSpray(tubes,seeds,tubeCapacity);
  let next = 0, count = 0, lastEmission = -Infinity;
  function reset() {
    count = next = 0;
    tubeSpray.reset();
    lastEmission = -Infinity;
    geometry.setDrawRange(0,0);
    sheet.reset();
    mist.clear();
  }
  return {
    mesh, impacts,
    update(boat: Boat, pixels: number, delta: number, propeller?:PropellerFrame, swell?:(x:number,z:number,time:number)=>number, speeds?:THREE.Vector2) {
      const pontoon = boat.spec.id === 'pontoon', runabout = boat.spec.id === 'runabout';
      if (pontoon!==material.uniforms.tubeSpray.value) {
        reset();
        if (pontoon && !tubeOrder) {
          const loop = new Uint16Array(2*tubeCapacity);
          for (let i=0;i<loop.length;i++) loop[i] = i%tubeCapacity;
          tubeOrder = new THREE.BufferAttribute(loop,1);
        }
        geometry.setIndex(pontoon ? tubeOrder : null);
        material.uniforms.tubeSpray.value = pontoon;
      }
      if (runabout) sheet.begin();
      const now = uniforms.time.value;
      if (now-lastEmission>1.45 && count) reset();
      const duration = Math.min(.08,delta);
      const cos = Math.cos(boat.heading), sin = Math.sin(boat.heading);
      const start = next, limit = pontoon ? tubeCapacity : capacity;
      const speed = boat.surge;
      const power = Math.sqrt(boat.spray) * THREE.MathUtils.smoothstep(boat.surge, 2.6, pontoon ? 8 : 12);
      material.uniforms.power.value = power;
      material.uniforms.waterLevel.value = boat.level;
      material.uniforms.pixels.value = pixels;
      const line = contact.geometry, points = line.getAttribute('sprayRoot'), band = line.getAttribute('band');
      const load = line.getAttribute('entryLoad');
      const bank = THREE.MathUtils.clamp(boat.roll * 2.3,-1,1);

      function emit(x:number,y:number,z:number,side:number,back:number,force:number,
        fx:number,fz:number,aft:number,outward:number,lift:number,drag:number,scale=1,width=0) {
        const vx = boat.velocity.x-fx*aft-fz*outward;
        const vz = boat.velocity.z-fz*aft+fx*outward;
        const flight = flightTime(x,y-boat.level,z,vx,lift,vz,drag,boat.clock-back,swell);
        position.setXYZ(next,x,y,z);
        launch.setXYZW(next,side,boat.velocity.x,boat.velocity.z,now-back);
        drift.setXYZW(next,vx,vz,force,width);
        arc.setXYZW(next,lift,drag,flight,scale);
        next = (next+1)%limit;
        count = Math.min(count+1,limit);
        lastEmission = now;
      }

      if (tubes.active && line.drawRange.count) tubeSpray.update(boat,power,duration,propeller,swell,emit);
      if (runabout && power > .02 && duration>0) for (let i = 0; i < line.drawRange.count; i += 6) {
        const a = line.index!.getX(i), b = line.index!.getX(i+1);
        const x = points.getX(a), z = points.getZ(a), dx = points.getX(b)-x, dz = points.getZ(b)-z;
        if (z*(z+dz)<=0) continue;
        const heel = 1+.22*bank*Math.sign(z);
        const left = heel*load.getX(a), right = heel*load.getX(b);
        const height = points.getY(a), rise = points.getY(b)-height;
        sheet.append(x,z,dx,dz,band.getX(a),band.getX(b),left,right,height,rise);
        const samples = Math.ceil(Math.hypot(dx,dz)*duration*7450);
        for (let j = 0; j < samples; j++) {
          const t = (j+.5)/samples, along = THREE.MathUtils.lerp(band.getX(a),band.getX(b),t);
          const pressure = sprayPressure(along);
          if (pressure < .025) continue;
          const back = ((seeds[next*3+1]*53)%1)*duration;
          const pressureLoad = pressure*THREE.MathUtils.lerp(left,right,t);
          const localX = x+dx*t, localZ = z+dz*t;
          const worldX = contact.position.x+cos*localX-sin*localZ-boat.velocity.x*back;
          const worldZ = contact.position.z+sin*localX+cos*localZ-boat.velocity.z*back;
          const force = Math.min(1.82,pressureLoad*material.uniforms.power.value);
          const seed = next*3;
          const y = contact.position.y+height+rise*t+.008;
          const exit = chineExit(speed,along,force,(z<0 ? speeds?.x : speeds?.y) ?? 2);
          const lift = exit.lift*(.42+.96*seeds[seed+1]);
          const outward = Math.sign(localZ)*exit.lateral*(.6+.84*seeds[seed+2]);
          const aft = exit.aft*(.78+.46*seeds[seed]);
          if (force>.22 && next%81===0) {
            mist.emit(worldX,y,worldZ,now-back,boat.velocity.x-cos*aft-sin*outward,lift*1.06,
              boat.velocity.z-sin*aft+cos*outward,force*.91);
          }
          emit(worldX,y,worldZ,localZ,back,force,cos,sin,aft,outward,lift,.47+1.85*seeds[seed+2],1.09);
        }
      }
      if (runabout && propeller && boat.throttle>0 && boat.churn>0 && line.drawRange.count>0) {
        const { hub,axis } = propeller;
        const thrust = Math.sqrt(boat.churn)*THREE.MathUtils.smoothstep(boat.surge,1,10);
        const samples = Math.round(duration*thrust*12400);
        const level = boat.level+(swell?.(hub.x,hub.z,boat.clock)??0);
        for (let j=0; j<samples; j++) {
          const seed = next*3, back = duration*(j+.5)/samples;
          const side = 2*seeds[seed]-1, u = seeds[seed+1], v = seeds[seed+2];
          const distance = .16+.67*v;
          const x = hub.x-distance*axis.x-.18*axis.z*side-boat.velocity.x*back;
          const z = hub.z-distance*axis.z+.18*axis.x*side-boat.velocity.z*back;
          const pulse = .5+.5*Math.sin((now-back)*32+side*2+v*3);
          const lift = (.93+1.57*u+.89*pulse)*thrust;
          const aft = 7.3+boat.surge*.48+5.3*v;
          const outward = side*(2.2+1.5*u)*thrust;
          const y = level+.184+.137*v;
          if (j%62===0) {
            mist.emit(x,y,z,now-back,boat.velocity.x-axis.x*aft-axis.z*outward,lift*1.25,
              boat.velocity.z-axis.z*aft+axis.x*outward,thrust*(.91+.34*pulse));
          }
          emit(x,y,z,.18*side,back,thrust*(.85+.64*pulse),
            axis.x,axis.z,aft,outward,lift,.48+1.56*v,1.54+.89*(1.-v));
        }
      }
      if (runabout || pontoon) sheet.finish(boat,speeds,swell,pontoon ? tubes : undefined,pontoon ? tubeSpray.roots : undefined);
      if (pontoon) {
        let first = (next+limit-count)%limit;
        while (count && now-launch.getW(first)>arc.getZ(first)+.31) {
          first = (first+1)%limit;
          count--;
        }
        geometry.setDrawRange(first,count);
      } else geometry.setDrawRange(0,count);
      if (next !== start) for (const attribute of [position,launch,drift,arc]) {
        const size = attribute.itemSize;
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(start*size,((next>start ? next : limit)-start)*size);
        if (next<start && next) attribute.addUpdateRange(0,next*size);
        attribute.needsUpdate = true;
      }
    },
    clear: reset,
    dispose() {
      mist.dispose(); impacts.removeFromParent(); impacts.material.dispose(); sheet.dispose();
      mesh.removeFromParent(); geometry.setIndex(tubeOrder); geometry.dispose(); material.dispose();
    },
  };
}
