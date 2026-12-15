import * as THREE from 'three';
import type { Boat } from '../boating/boat';
import type { PropellerFrame } from '../boating/boatPropeller';
import type { Waterline } from '../boating/boatContact';

export const simulationSpan = 120;
const waveSpeed = 3.22;
export function wakeGridOrigin(target:THREE.Vector2,boat:Boat,pitch:number) {
  const x = boat.position.x-.78*boat.velocity.x;
  const z = boat.position.z-.78*boat.velocity.z;
  return target.set(Math.round(x/pitch)*pitch,Math.round(z/pitch)*pitch);
}

const vertexShader = `
  void main() { gl_Position = vec4(position.xy,0.,1.); }
`;

export const displacementSampling = `
  uniform sampler2D displacement, shortWaves;
  uniform vec2 displacementCentre;
  vec4 displacedWater(vec2 world) {
    vec2 q = (world-displacementCentre)*vec2(1.,-1.)/${simulationSpan}.;
    float edge = max(abs(q.x),abs(q.y));
    vec4 primary = texture2D(displacement,q+.5);
    vec4 secondary = texture2D(shortWaves,q+.5);
    return (primary+secondary)*(1.-smoothstep(.41,.494,edge));
  }
`;

const integrate = (cells:number,pitch:number) => `
  uniform sampler2D displacement, shortWaves;
  uniform vec2 shift, origin;
  uniform vec4 stern, port, starboard, motor;
  layout(location=1) out vec4 secondaryWave;
  uniform float dt;
  vec3 sampleCell(sampler2D history, ivec2 p) {
    if (any(lessThan(p,ivec2(0))) || any(greaterThanEqual(p,ivec2(${cells})))) return vec3(0.);
    return texelFetch(history,p,0).rgb;
  }
  float profile(float x) { return exp(-x*x); }
  vec4 propagate(sampler2D history, ivec2 cell, float c2) {
    vec3 old = sampleCell(history,cell);
    vec3 west = sampleCell(history,cell-ivec2(1,0)), east = sampleCell(history,cell+ivec2(1,0));
    vec3 south = sampleCell(history,cell-ivec2(0,1)), north = sampleCell(history,cell+ivec2(0,1));
    float stepRatio = dt/${pitch};
    vec2 gradient = vec2(east.r,north.r)-old.rr;
    float laplace = west.r+south.r+east.r+north.r-4.*old.r;
    float divergence = old.g-west.g+old.b-south.b;
    float gravity = c2*stepRatio;
    vec2 flux = old.gb-gravity*gradient;
    float height = old.r+stepRatio*((gravity+.087)*laplace-divergence);
    float steep = length(vec2(east.r-west.r,north.r-south.r))/(2.*${pitch});
    return vec4(height,flux,steep);
  }
  void main() {
    if (dt<=0.) { gl_FragColor=secondaryWave=vec4(0.); return; }
    ivec2 cell = ivec2(gl_FragCoord.xy)+ivec2(shift);
    vec4 gravityWave = propagate(displacement,cell,${waveSpeed*waveSpeed});
    vec4 chop = propagate(shortWaves,cell,3.24);
    float height = gravityWave.r;
    vec2 flux = gravityWave.gb;
    vec2 uv = gl_FragCoord.xy/${cells}.-.5;
    vec2 p = origin+uv*vec2(${simulationSpan}.,-${simulationSpan}.)-stern.xy;
    vec2 normal = vec2(-stern.w,stern.z);
    float forward = dot(p,stern.zw);
    float lateral = dot(p,normal);
    if (forward>-.54 && forward<1.85 && abs(lateral)<3.6) {
      vec4 edge = lateral<0. ? port : starboard;
      float weight = smoothstep(-.54,.22,forward)*(1.-smoothstep(.79,1.85,forward));
      float attach = 1.-exp(-weight*dt*edge.w);
      float radius = edge.x+.34+(.96-forward)*edge.z*.068;
      float x = abs(lateral)-radius;
      float width = .42+.16*edge.y;
      float shoulder = profile(x/width);
      float hollow = profile((x+.74)/.42);
      float keel = profile(lateral/.74);
      float head = edge.y*(.268*shoulder-.108*hollow-.081*keel);
      vec2 direction = normal*vec2(1.,-1.)*sign(lateral);
      vec2 face = vec2(x)+direction*(.5*${pitch});
      vec2 push = exp(-face*face/(width*width))-.41*exp(-pow(abs(face+.74)/.42,vec2(2.)));
      height = mix(height,head,attach);
      flux = mix(flux,direction*edge.z*.268*edge.y*push,attach);
      float backwash = edge.y*(.099*profile((x+.54)/.31)-.068*profile((x+.92)/.28));
      chop.rgb = mix(chop.rgb,vec3(backwash,direction*backwash*1.63),attach);
    }
    if (motor.w>.001 && forward<0. && forward>-4.8) {
      float arm = lateral-motor.x;
      float behind = -forward-motor.y;
      float crossJet = arm-motor.z*behind;
      float radius = .28+.16*max(0.,behind);
      float shear = crossJet/radius;
      float power = motor.w*smoothstep(-.2,.3,behind)*(1.-smoothstep(.62,2.9,behind));
      float entrain = 1.-exp(-23.*dt*power*profile(shear*.61));
      float surge = .086*profile(abs(shear)-1.)-.067*profile(shear);
      vec2 thrust = normal*clamp(shear,-1.,1.)*.31-stern.zw*.42;
      chop.rgb = mix(chop.rgb,vec3(surge,thrust*vec2(1.,-1.)),entrain);
    }
    float steep = gravityWave.a;
    float spill = smoothstep(.111,.37,height+.23*steep)*smoothstep(.19,.78,length(flux));
    float border = smoothstep(.42,.5,max(abs(uv.x),abs(uv.y)));
    float loss = exp(-dt*(.176+.62*spill+24.*border));
    float breaking = smoothstep(.085,.24,chop.r+.18*chop.a)*smoothstep(.12,.36,length(chop.gb));
    float shoalLoss = exp(-dt*(.46+1.44*breaking+24.*border));
    secondaryWave = vec4(clamp(chop.r,-.17,.17)*shoalLoss,clamp(chop.gb,vec2(-.64),vec2(.64))*shoalLoss,breaking*.56);
    gl_FragColor = vec4(clamp(height,-.44,.52)*loss,clamp(flux,vec2(-1.95),vec2(1.95))*loss,spill);
  }
`;

export function createHullDisplacement(compact=false) {
  const cells = compact ? 448 : 640;
  const pitch = simulationSpan/cells;
  const buffers = [0,1].map(()=>new THREE.WebGLRenderTarget(cells,cells,{
    type:THREE.HalfFloatType, count:2, depthBuffer:false, minFilter:THREE.LinearFilter, magFilter:THREE.LinearFilter,
  }));
  const uniforms = { displacement:{value:buffers[0].texture}, shortWaves:{value:buffers[0].textures[1]}, displacementCentre:{value:new THREE.Vector2()} };
  const origin = new THREE.Vector2(), shift = new THREE.Vector2();
  const sources = Array.from({length:4},()=>new THREE.Vector4(0,0,0,0));
  const previous = sources.map(v=>v.clone()), input = sources.map(v=>v.clone());
  const dt = {value:0};
  const evolve = new THREE.ShaderMaterial({
    uniforms:{ ...uniforms, origin:{value:origin}, shift:{value:shift}, dt,
      stern:{value:input[0]}, port:{value:input[1]}, starboard:{value:input[2]}, motor:{value:input[3]} },
    vertexShader, fragmentShader:integrate(cells,pitch), depthTest:false, depthWrite:false,
  });
  const centre = new THREE.Vector2(), reach = {value:0};
  const apply = new THREE.ShaderMaterial({
    uniforms:{ ...uniforms, centre:{value:centre}, reach, targetSize:{value:0} },
    vertexShader:`
      uniform vec2 centre, displacementCentre;
      uniform float reach;
      void main() {
        vec2 offset = (displacementCentre-centre)*vec2(1.,-1.);
        vec2 corner = offset+position.xy*${simulationSpan/2}.;
        gl_Position = vec4(corner/reach,0.,1.);
      }
    `,
    depthTest:false, depthWrite:false, transparent:true,
    blending:THREE.CustomBlending, blendSrc:THREE.OneFactor, blendDst:THREE.OneFactor,
    fragmentShader:`
      ${displacementSampling}
      uniform vec2 centre;
      uniform float reach, targetSize;
      void main() {
        vec2 p = centre+(gl_FragCoord.xy/targetSize-.5)*vec2(2.,-2.)*reach;
        vec4 wave = displacedWater(p);
        float peak = max(0.,wave.r);
        float h = wave.r+1.12*peak*peak;
        gl_FragColor=vec4(h,.49*wave.a,.24*wave.a,.43*wave.a);
      }
    `,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2),evolve);
  const camera = new THREE.Camera();
  quad.frustumCulled = false;
  let last = NaN, index = 0, emitting = false;

  function sampleHull(boat:Boat, line:Waterline|null, jet?:PropellerFrame) {
    const reverse = boat.surge<0;
    const heading = boat.heading + (reverse ? Math.PI : 0);
    const dx = Math.cos(heading), dz = Math.sin(heading);
    const aft = line ? (reverse ? -line.bow : line.stern) : 0;
    sources[0].set(boat.position.x+dx*aft,boat.position.z+dz*aft,dx,dz);
    const speed = Math.abs(boat.surge);
    const drive = line ? THREE.MathUtils.smoothstep(speed,.24,7.4) : 0;
    sources[3].set(0,0,0,0);
    if (jet && line && !reverse && boat.throttle>0) {
      const x = jet.hub.x-sources[0].x, z = jet.hub.z-sources[0].y;
      sources[3].set(z*dx-x*dz,-x*dx-z*dz,jet.axis.x*dz-jet.axis.z*dx,boat.churn*drive);
    }
    for (let i=0;i<2;i++) {
      const side = reverse ? 1-i : i;
      const width = line?.widths.getComponent(side) ?? 0;
      const load = line ? (side===0 ? line.port : line.starboard) : 0;
      const factor = drive*(.15+.86*load)*Math.sqrt(width);
      const outward = line?.speeds.getComponent(side) ?? 0;
      sources[i+1].set(width,factor,outward,Math.sqrt(drive)*(16+speed*1.8));
    }
  }
  function reset() { last=NaN; emitting=false; }
  return {
    uniforms, reset,
    advance(renderer:THREE.WebGLRenderer,boat:Boat,line:Waterline|null,jet?:PropellerFrame) {
      const clock = boat.clock, delta = clock-last;
      wakeGridOrigin(origin,boat,pitch);
      shift.subVectors(origin,uniforms.displacementCentre.value).multiplyScalar(1/pitch).round();
      shift.y *= -1;
      const valid = delta>=0 && delta<.25 && shift.lengthSq()<cells*cells*.16;
      if (valid && delta===0) return;
      sampleHull(boat,line,jet);
      const steps = valid ? Math.max(1,Math.ceil(delta*waveSpeed/(pitch*.61))) : 1;
      dt.value = valid ? delta/steps : 0;
      quad.material=evolve;
      for (let i=1;i<=steps;i++) {
        for (let j=0;j<input.length;j++) {
          input[j].lerpVectors(previous[j],sources[j],valid && emitting && line ? i/steps : 1);
        }
        index=1-index;
        renderer.setRenderTarget(buffers[index]);
        renderer.render(quad,camera);
        uniforms.displacement.value=buffers[index].texture;
        uniforms.shortWaves.value=buffers[index].textures[1];
        shift.set(0,0);
      }
      sources.forEach((s,i)=>previous[i].copy(s));
      uniforms.displacementCentre.value.copy(origin);
      last=clock;
      emitting=!!line;
    },
    addTo(renderer:THREE.WebGLRenderer,destination:THREE.WebGLRenderTarget,x:number,z:number,half:number) {
      centre.set(x,z);
      reach.value=half;
      apply.uniforms.targetSize.value=destination.width;
      const autoClear=renderer.autoClear;
      try {
        quad.material=apply;
        renderer.autoClear=false;
        renderer.setRenderTarget(destination);
        renderer.render(quad,camera);
      } finally { renderer.autoClear=autoClear; }
    },
    dispose() {
      buffers.forEach(buffer=>buffer.dispose());
      evolve.dispose(); apply.dispose(); quad.geometry.dispose();
    },
  };
}
