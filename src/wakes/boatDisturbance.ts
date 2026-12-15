import * as THREE from 'three';

const waveSpeed = 1.32;

export function createBoatDisturbance(detail:THREE.WebGLRenderTarget, reach:number) {
  const size = detail.width, pixel = 2*reach/size;
  const rate = waveSpeed/pixel;
  const targets = [0,1].map(() => new THREE.WebGLRenderTarget(size,size,{
    type:THREE.HalfFloatType, depthBuffer:false, minFilter:THREE.NearestFilter, magFilter:THREE.NearestFilter,
  }));
  const history = { value:targets[0].texture };
  const shift = new THREE.Vector2(), step = { value:0 };
  const vertexShader = `
    void main() { gl_Position = vec4(position.xy,0.,1.); }
  `;
  const evolve = new THREE.ShaderMaterial({
    uniforms:{ history, forcing:{value:detail.texture}, shift:{value:shift}, dt:step },
    depthTest:false, depthWrite:false, vertexShader,
    fragmentShader:`
      uniform sampler2D history, forcing;
      uniform vec2 shift;
      uniform float dt;
      vec3 previous(ivec2 p) {
        if (any(lessThan(p,ivec2(0))) || any(greaterThanEqual(p,ivec2(${size})))) return vec3(0.);
        return texelFetch(history,p,0).rgb;
      }
      void main() {
        ivec2 cell = ivec2(gl_FragCoord.xy);
        vec2 wake = texelFetch(forcing,cell,0).rg;
        float pressure = clamp(wake.r+.066*min(1.6,wake.g),-.23,.42);
        if (dt<=0.) { gl_FragColor=vec4(0.,0.,pressure,0.); return; }
        ivec2 p = cell+ivec2(shift);
        vec3 centre = previous(p);
        vec2 laplace = previous(p+ivec2(1,0)).rg+previous(p-ivec2(1,0)).rg+
                       previous(p+ivec2(0,1)).rg+previous(p-ivec2(0,1)).rg-4.*centre.rg;
        vec2 edge = abs(gl_FragCoord.xy/${size}.-.5);
        float absorb = smoothstep(.394,.5,max(edge.x,edge.y));
        float drag = exp(-dt*(1.64+32.*absorb));
        float impulse = (centre.b-pressure)*2.35;
        float speed = (centre.g+impulse+dt*dot(laplace,vec2(${rate*rate},1.45)))*drag;
        float h = (centre.r+speed*dt)*exp(-dt*(.38+22.*absorb));
        gl_FragColor = vec4(clamp(h,-.068,.068),speed,pressure,0.);
      }
    `,
  });
  const apply = new THREE.ShaderMaterial({
    uniforms:{ history }, vertexShader, depthTest:false, depthWrite:false,
    transparent:true, blending:THREE.CustomBlending, blendSrc:THREE.OneFactor, blendDst:THREE.OneFactor,
    fragmentShader:`
      uniform sampler2D history;
      void main() {
        float h = texelFetch(history,ivec2(gl_FragCoord.xy),0).r;
        gl_FragColor = vec4(h,0.,0.,0.);
      }
    `,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2),evolve);
  quad.frustumCulled = false;
  const camera = new THREE.Camera();
  let index = 0, last = NaN, lastX = 0, lastZ = 0;
  return {
    quad, targets,
    advance(renderer:THREE.WebGLRenderer, x:number, z:number, clock:number) {
      shift.set(Math.round((x-lastX)/pixel),Math.round((lastZ-z)/pixel));
      const elapsed = clock-last;
      const continuous = elapsed>=0 && elapsed<.25 && shift.lengthSq()<size*size*.25;
      if (!continuous || elapsed>0 || shift.lengthSq()>0) {
        const dt = continuous ? elapsed : 0;
        const steps = Math.max(1,Math.ceil(dt*rate/.59));
        step.value = dt/steps;
        quad.material = evolve;
        for (let i=0; i<steps; i++) {
          index = 1-index;
          renderer.setRenderTarget(targets[index]);
          renderer.render(quad,camera);
          history.value = targets[index].texture;
          shift.set(0,0);
        }
        lastX = x;
        lastZ = z;
        last = clock;
      }
      renderer.setRenderTarget(detail);
      const clear = renderer.autoClear;
      try {
        renderer.autoClear = false;
        quad.material = apply;
        renderer.render(quad,camera);
      } finally {
        renderer.autoClear = clear;
      }
    },
    reset() { last = NaN; },
    dispose() {
      for (const target of targets) target.dispose();
      quad.geometry.dispose();
      evolve.dispose();
      apply.dispose();
    },
  };
}
