import type { Boat } from '../boating/boat';
import { displacementSampling, simulationSpan as span, wakeGridOrigin } from './boatDisplacement';
import * as THREE from 'three';

export const foamSampling = `
  uniform sampler2D foamHistory;
  uniform vec2 foamCentre;
  vec4 residualFoam(vec2 p) {
    vec2 q = (p-foamCentre)*vec2(1.,-1.)/${span}.;
    float weight = 1.-smoothstep(.4,.49,max(abs(q.x),abs(q.y)));
    return texture2D(foamHistory,q+.5)*weight;
  }
`;

export function createFoamFlow(fields: Record<string,THREE.IUniform>, sampling: string, compact=false) {
  const size = compact ? 512 : 768;
  const targets = [0,1].map(() => new THREE.WebGLRenderTarget(size,size,{
    type:THREE.HalfFloatType, count:2, depthBuffer:false, minFilter:THREE.LinearFilter, magFilter:THREE.LinearFilter,
  }));
  for (const target of targets) target.textures[1].format = THREE.RGFormat;
  let current = 0, lastTime = NaN;
  const uniforms = {
    foamCentre: { value:new THREE.Vector2() },
    foamHistory: { value:targets[current].texture },
  };
  const transport = {value:targets[current].textures[1]};
  const origin = new THREE.Vector2();
  const step = { value:0 }, time = { value:0 };
  const material = new THREE.ShaderMaterial({
    uniforms:{ ...fields, ...uniforms, transport, origin:{value:origin}, stepTime:step, clockTime:time },
    depthWrite:false, depthTest:false,
    vertexShader:`
      varying vec2 coord;
      void main() { coord = uv; gl_Position = vec4(position.xy,0.,1.); }
    `,
    fragmentShader:`
      ${displacementSampling}
      ${sampling}
      ${foamSampling}
      varying vec2 coord;
      uniform vec2 origin;
      uniform float stepTime, clockTime, washPower;
      uniform vec4 washFrame;
      uniform sampler2D bubbles, transport;
      uniform bool hasWake;
      layout(location=1) out vec4 nextFlow;
      vec2 velocityAt(vec2 p) {
        vec2 uv = (p-foamCentre)*vec2(1.,-1.)/${span}.;
        return texture2D(transport,uv+.5).xy;
      }
      void main() {
        if (stepTime<=0.) { gl_FragColor=vec4(0.); nextFlow=vec4(0.); return; }
        vec2 p = origin + (coord-.5)*vec2(${span}.,-${span}.);
        vec4 source = fieldAt(p);
        float seed = texture2D(bubbles,p*.065+vec2(.026,-.013)*clockTime).g;
        float small = texture2D(bubbles,p*.19+seed*.21-clockTime*.031).g;
        vec2 curl = vec2(-dFdy(seed),-dFdx(seed)) * ${size/span};
        vec2 push = vec2(-dFdx(source.a),dFdy(source.a)) * ${size/span};
        vec2 velocity = velocityAt(p);
        vec2 midpoint = velocityAt(p-velocity*(.5*stepTime));
        vec2 from = p-midpoint*stepTime;
        vec4 old = residualFoam(from);
        vec4 wave = hasWake ? displacedWater(p) : vec4(0.);
        vec2 momentum = wave.gb*vec2(1.,-1.);
        vec2 breaking = vec2(-dFdx(source.r),dFdy(source.r)) * ${size/span};
        float spilling = smoothstep(.075,.31,source.r)*smoothstep(.12,1.,source.g);
        float turbulence = min(1.,old.g+.82*source.a);
        vec2 densityGradient = vec2(dFdx(old.g),-dFdy(old.g))*${size/span};
        vec2 circulation = vec2(-densityGradient.y,densityGradient.x);
        circulation *= 1.9*(seed-.5)/(.53+length(circulation));
        vec2 target = vec2(-.13,.045) + (.37+1.86*turbulence)*curl;
        target += circulation + .94*push/(.7+length(push))+momentum*(1.36+2.41*wave.a);
        target += .82*spilling*breaking/(.36+length(breaking));
        vec2 axis = washFrame.zw, side = vec2(-axis.y,axis.x);
        vec2 arm = p-washFrame.xy;
        float trail = -dot(arm,axis), across = dot(arm,side);
        float cone = .32+.21*max(0.,trail);
        float shaft = across/cone;
        float thrust = washPower*smoothstep(-.18,.36,trail)*exp(-max(0.,trail)*.31);
        float jet = thrust*exp(-.74*shaft*shaft);
        float swirl = sin(trail*2.84+clockTime*4.87+seed*4.73);
        target += jet*(-axis*(5.1+.94*swirl)+side*(shaft*2.9+1.6*swirl));
        velocity = mix(velocityAt(from),target,1.-exp(-stepTime*(1.48+6.*source.a+12.*jet+7.*wave.a)));
        vec2 displacementUV = (old.ba + p-from)*exp(-stepTime*(.64+.47*jet));
        float strain = clamp((dFdy(velocity.y)-dFdx(velocity.x))*${size/span},-3.,2.);
        float instability = smoothstep(.23,.79,small+.36*(seed-.5));
        vec2 loss = vec2(.41+.51*instability-.17*strain,.29-.06*strain);
        vec2 residue = old.rg*exp(-stepTime*loss);
        float crest = wave.a*smoothstep(.19,.76,.4*seed+.6*small);
        vec2 birth = vec2(max(0.,source.g-.49*wave.a)+1.13*crest,source.b+.19*crest);
        birth *= vec2(.19+1.15*instability,.66+.34*seed);
        float vent = .17*residue.g*smoothstep(.54,.95,small);
        vec2 dose = stepTime*(birth*vec2(12.,8.)+vec2(vent,0.));
        vec2 density = residue+(vec2(1.42,1.23)-residue)*(1.-exp(-dose));
        nextFlow = vec4(velocity,0.,0.);
        gl_FragColor = vec4(density,displacementUV);
      }
    `,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  quad.frustumCulled = false;
  const camera = new THREE.Camera();
  return {
    uniforms, quad, targets,
    advance(renderer: THREE.WebGLRenderer, boat:Boat) {
      const clock = boat.clock;
      const elapsed = clock-lastTime;
      if (elapsed===0) return;
      step.value = elapsed>0 && elapsed<.25 ? elapsed : 0;
      time.value = clock;
      wakeGridOrigin(origin,boat,span/size);
      current = 1-current;
      renderer.setRenderTarget(targets[current]);
      renderer.render(quad,camera);
      transport.value=targets[current].textures[1];
      uniforms.foamCentre.value.copy(origin);
      uniforms.foamHistory.value = targets[current].texture;
      lastTime = clock;
    },
    reset() { lastTime = NaN; },
    dispose() {
      for (const target of targets) target.dispose();
      quad.geometry.dispose();
      material.dispose();
    },
  };
}
