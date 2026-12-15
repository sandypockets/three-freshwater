import { foamSampling } from './boatFoamFlow';
import { boatWaves } from '../waves/boatSwell';
import * as THREE from 'three';
import { cockpitUniforms, cockpitVolume } from '../boating/runaboutInterior';


export function createSpindrift(fields: Record<string,THREE.IUniform>, sampling: string, spray: THREE.ShaderMaterial) {
  const geometry = new THREE.BufferGeometry();
  const count = 65536;
  const seeds = new Float32Array(count*3);
  let state = 2249;
  for (let i=0; i<seeds.length; i++) {
    state = (Math.imul(state,1664525)+1013904223) >>> 0;
    seeds[i] = state/4294967296;
  }
  geometry.setAttribute('position',new THREE.BufferAttribute(seeds,3));
  const material = new THREE.ShaderMaterial({
    uniforms: { ...fields, ...cockpitUniforms, pixels:spray.uniforms.pixels, light:spray.uniforms.light, spraySun:spray.uniforms.spraySun },
    transparent:true, depthWrite:false,
    vertexShader:`
      ${sampling}
      ${foamSampling}
      ${boatWaves}
      ${cockpitVolume}
      uniform bool pontoonWake;
      uniform float pixels, pontoonSpeed, washPower;
      uniform vec3 spraySun;
      uniform vec4 riverHull, washFrame, channels[2];
      varying vec4 droplet;
      varying vec2 axis;
      varying float burstSize;
      const float propShare = .41, streamShare = .67;
      void sternSpray() {
        bool tunnel = position.z>=propShare;
        float side = position.x<.5 ? -1. : 1.;
        vec4 gap = channels[position.x<.5 ? 0 : 1];
        float strength = tunnel ? sqrt(max(0.,gap.w)) : smoothstep(1.7,6.4,pontoonSpeed)*min(1.22,1.52*sqrt(washPower));
        if (strength<.03) return;
        float spread = fract(position.x*2.);
        float depth = tunnel ? (position.z-propShare)/(streamShare-propShare) : position.z/propShare;
        float seed = fract(position.y*31.81+position.x*9.53);
        float high = smoothstep(.28,.94,seed);
        float duration = tunnel ? (1.79+.87*depth)/max(5.6,pontoonSpeed) : .121+.114*depth+.045*high;
        float phase = fract(diveTime/duration+position.y);
        float age = phase*duration;
        float origin = diveTime-age;
        float swirl = sin(17.3*origin+side*1.86+spread*.73);
        float surge = sin(31.4*origin-3.8*spread+side);
        float push = .93+.24*swirl+.146*surge;
        vec2 axisFlow = tunnel ? riverHull.zw : washFrame.zw;
        vec2 crossFlow = side*vec2(-axisFlow.y,axisFlow.x);
        float speed, run, drift, off, lift;
        if (tunnel) {
          speed = (.84+.23*spread)*pontoonSpeed;
          run = -gap.x-.71+age*speed;
          drift = (2.03*spread-.72+.37*swirl)*strength;
          off = abs(gap.y)+gap.z*(depth*1.84-.92)+drift*age;
          lift = (.66+.82*high+.46*depth)*strength*push;
        } else {
          float rebound = 1.-smoothstep(.13,.32,depth);
          speed = (.72+.33*spread)*pontoonSpeed+2.27*strength;
          run = -.31+.136*depth+age*speed+.45*rebound;
          drift = (.71+2.41*spread)*strength*push+.38*side*swirl;
          off = .073+spread*.116+depth*.087+drift*age;
          off = mix(off,.039+.08*spread+.061*swirl+.064*surge+drift*age*.53,rebound);
          lift = (.82+1.37*high+depth*.43)*strength*push;
        }
        vec2 p = (tunnel ? riverHull.xy : washFrame.xy)+off*crossFlow-run*axisFlow;
        vec4 water = fieldAt(p);
        float rise = age*(lift-4.905*age);
        float cap = (.036+.086*depth)*strength+.52*water.r+rise;
        float life = smoothstep(0.,.12,phase)*(1.-smoothstep(.41,1.,phase));
        float alpha = strength*push*life*smoothstep(.04,.79,water.g+.58*water.a);
        if (alpha<.023) return;
        vec3 at = vec3(p.x,boatPatch.z+riverSwell(p).x+cap,p.y);
        vec4 eye = viewMatrix*vec4(at,1.);
        vec2 slide = drift*crossFlow-speed*axisFlow;
        vec2 motion = (mat3(viewMatrix)*vec3(slide.x,lift-9.81*age,slide.y)).xy;
        axis = normalize(motion+vec2(.0001))*vec2(1.,-1.);
        float back = pow(max(0.,dot(spraySun,normalize(at-cameraPosition))),5.);
        float sun = .27+.61*seed+.38*back+.42*smoothstep(.046,.267,cap)+.13*swirl;
        float size = mix(.033+.051*depth,.008+.018*spread,high)*(1.-.48*phase);
        float diameter = size*pixels/max(.1,-eye.z);
        burstSize = 1.+high;
        droplet = vec4(position.xy,alpha*min(1.,diameter*diameter)*(1.+.42*smoothstep(30.,46.,diameter)),-sun);
        gl_PointSize = clamp(diameter,1.,32.);
        gl_Position = projectionMatrix*eye;
      }
      void main() {
        burstSize = 0.;
        gl_PointSize = 1.;
        gl_Position = vec4(2.,2.,2.,1.);
        if (pontoonWake && position.z<streamShare) {
          sternSpray();
          return;
        }
        vec2 across = vec2(-riverHull.w,riverHull.z);
        float span = pontoonWake ? 6. : 24.;
        vec2 origin = boatPatch.xy-.5*span;
        if (pontoonWake) origin -= 5.34*riverHull.zw;
        vec2 p = origin+mod(position.xy*span-origin,span);
        float plume=1.;
        if (pontoonWake) {
          vec2 arm=p-riverHull.xy;
          float aft=-dot(arm,riverHull.zw);
          float off=abs(dot(arm,across));
          plume=smoothstep(2.35,3.51,aft)*(1.-smoothstep(6.54,8.92,aft));
          plume*=smoothstep(2.6,5.,pontoonSpeed)*(1.-smoothstep(1.39,2.07,off));
          if (plume<.01) return;
        }
        vec4 residue = residualFoam(p);
        vec2 carry = residue.ba;
        p += carry/(1.+length(carry)*.76);
        vec4 wake = fieldAt(p);
        float cap = smoothstep(.035,.21,wake.r)*smoothstep(.17,.89,wake.g);
        float boil = smoothstep(.69,1.91,wake.g)*smoothstep(.11,.94,wake.a);
        float energy = max(cap,.89*boil)+.32*residue.r*smoothstep(.05,.22,wake.r);
        if (pontoonWake) energy=plume*max(.88*cap,boil);
        float edge = max(abs(p.x-boatPatch.x),abs(p.y-boatPatch.y));
        energy *= 1.-smoothstep(9.,12.,edge);
        if (energy<.025) return;
        vec2 stepX = vec2(.13,0.);
        vec2 slope = vec2(fieldAt(p-stepX).r-fieldAt(p+stepX).r,fieldAt(p-stepX.yx).r-fieldAt(p+stepX.yx).r);
        vec2 crest = slope/(.08+length(slope))+.65*across*sign(dot(p-riverHull.xy,across));
        vec3 at = vec3(p.x,boatPatch.z+riverSwell(p).x+wake.r,p.y);
        float seed = pontoonWake ? (position.z-streamShare)/(1.-streamShare) : position.z;
        if (pontoonWake) {
          vec2 d = p-washFrame.xy;
          float run = -dot(d,washFrame.zw);
          float off = dot(d,vec2(-washFrame.w,washFrame.z));
          float jet = 1.-smoothstep(.11,.42+.164*max(0.,run),abs(off));
          float lift = smoothstep(.49,1.,seed);
          float thrust = smoothstep(.13,1.,wake.a);
          float phase = fract(5.4*diveTime+position.x*15.71+position.y*.94);
          float burst = phase*(1.-phase)*4.;
          float intensity = .61+.39*jet;
          at.y += (.014+.048*position.y+.128*lift*burst)*energy*intensity;
          at.xz += crest*(.034+.12*lift*phase);
          vec4 eye = viewMatrix*vec4(at,1.);
          float back = pow(max(0.,dot(spraySun,normalize(at-cameraPosition))),4.);
          float lum = .56+.48*position.x+.38*back+.17*dot(slope,spraySun.xz)+.11*jet;
          float scale = (.061+.113*position.y+.032*thrust)*(1.-.85*lift)*(.85+.18*jet);
          float opacity = energy*(.45+.69*position.y)*mix(1.,burst,lift)*intensity;
          axis=vec2(cos(seed*23.),sin(seed*23.));
          droplet = vec4(position.xy,opacity,-lum);
          gl_PointSize=clamp(scale*pixels/max(.1,-eye.z),1.,58.);
          gl_Position=projectionMatrix*eye;
          return;
        }
        if (seed<.61) {
          float scale = .054+.116*position.y+.076*boil;
          at.xz += .067*crest;
          at.y += (.009+.036*position.x)*energy;
          if (inCockpit(at,.085)) return;
          vec4 eye = viewMatrix*vec4(at,1.);
          float back = pow(max(0.,dot(spraySun,normalize(at-cameraPosition))),4.);
          float light = .83+.22*position.x+.48*back+.19*dot(slope,spraySun.xz);
          axis = vec2(cos(seed*10.),sin(seed*10.));
          droplet = vec4(position.xy,energy*(.52+.38*position.y),-light);
          gl_PointSize = clamp(scale*pixels/max(.1,-eye.z),1.,44.);
          gl_Position = projectionMatrix*eye;
          return;
        }
        seed=(seed-.61)/.39;
        float lift = .72+1.55*seed;
        float flight = lift*(2./9.81);
        float u = fract(diveTime/flight+position.x*7.);
        float age = u*flight;
        vec2 velocity = crest*(1.14+position.y)+carry*.76;
        vec2 drift = vec2(-2.1,.54)*age*age;
        at.xz += velocity*age+drift;
        at.y += age*(lift-4.905*age);
        if (inCockpit(at,.06)) return;
        vec4 eye = viewMatrix*vec4(at,1.);
        vec2 flow = (mat3(viewMatrix)*vec3(velocity.x,lift-9.81*age,velocity.y)).xy;
        axis = normalize(flow+vec2(.0001))*vec2(1.,-1.);
        float mist = smoothstep(.76,.98,seed);
        float size = (.014+.022*position.y+mist*(.054+.095*u))*pixels/max(.1,-eye.z);
        float opacity = energy*smoothstep(0.,.13,u)*(1.-smoothstep(.46,1.,u))*min(1.,size*size);
        droplet = vec4(position.xy,opacity,mist);
        gl_PointSize = clamp(size,1.,40.);
        gl_Position = projectionMatrix*eye;
      }`,
    fragmentShader:`
      uniform vec3 light;
      uniform sampler2D foamMap;
      uniform bool pontoonWake;
      varying vec4 droplet;
      varying vec2 axis;
      varying float burstSize;
      void main() {
        vec2 q = gl_PointCoord*2.-1.;
        if (burstSize>0.) {
          vec2 uv = vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x))*(.45+burstSize));
          float radius = dot(uv,uv);
          if (radius>1.) discard;
          float envelope = 1.-smoothstep(.0,1.,radius);
          float grain = textureLod(foamMap,droplet.yx+uv*vec2(.092,.169),.42).r;
          float pores = smoothstep(.31,.79,grain+.042*envelope);
          float opacity = min(.92,droplet.z*envelope*(.036+.53*pores*pores));
          float alpha = opacity*(2.-opacity);
          if (alpha<.004) discard;
          vec3 colour = mix(vec3(.36,.57,.64),vec3(.99,.99,.96),pores);
          float bright = -droplet.w*(.29+1.24*grain-.24*q.y);
          gl_FragColor = vec4(light*colour*bright,min(.86,alpha));
          #include <colorspace_fragment>
          return;
        }
        bool rolling = droplet.w<0.;
        float aspect = rolling ? 1.21 : mix(2.5,1.08,droplet.w);
        vec2 p = vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x))*aspect);
        float textureValue = texture2D(foamMap,droplet.xy+p*(rolling?.16:.095)).r;
        float edge = 1.-smoothstep(.04,1.,dot(p,p));
        float alpha = droplet.z*edge*(rolling ? smoothstep(.26,.76,textureValue) : mix(.68,.105,droplet.w));
        if (pontoonWake) {
          if (edge==0.) discard;
          float fine=textureLod(foamMap,droplet.yx+p*.171,1.).r;
          float veil=.41*textureValue+.59*fine;
          alpha=droplet.z*edge*smoothstep(.28,.77,veil);
          textureValue=veil;
        }
        if (alpha<.003) discard;
        float lightScale = rolling ? -droplet.w*(.49+.93*textureValue) : .82+.64*textureValue;
        gl_FragColor = vec4(light*vec3(.89,.97,.99)*lightScale,min(.92,alpha*(.36+textureValue)));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Points(geometry,material);
  mesh.name = 'boat-crest-spray';
  mesh.renderOrder = 4;
  mesh.frustumCulled = false;
  return mesh;
}
