import * as THREE from 'three';
import { createPlanarReflection } from './diveReflections';

const interval = 1 / 12;

const wetShadowMap = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  'interleavedGradientNoise( gl_FragCoord.xy ) * PI2', 'PI * .25',
);

export function stableWaterShadows(fragment:string) {
  return fragment.replace('#include <shadowmap_pars_fragment>',wetShadowMap);
}

export const pontoonOptics = {
  tubeField: { value: null as THREE.Texture | null },
  tubeFrame: { value: new THREE.Vector4(0,0,0,0) },
};

export const wakeLamplight = `
  uniform sampler2D tubeField, boatMask;
  uniform vec4 tubeFrame, boatPatch;
  float wakeIncidence(vec3 here, vec3 toLamp, float original) {
    vec3 ray = here * mat3(viewMatrix);
    float height = (cameraPosition.y-boatPatch.z)+ray.y;
    vec2 local = (cameraPosition.xz-tubeFrame.xy)+ray.xz;
    vec2 offset = local*vec2(1.,-1.)*tubeFrame.z;
    float rim = max(abs(offset.x),abs(offset.y));
    if (rim>=.49 || abs(height)>.62) return original;
    vec2 uv = .5+offset;
    vec4 wake = textureLod(tubeField,uv,0.);
    float contact = 1.-smoothstep(.084,.191,abs(height-wake.r));
    if (contact<=0.) return original;
    float coast = textureLod(boatMask,boatMaskUV(tubeFrame.xy+local),0.).r;
    if (coast<=.51) return original;
    vec2 gradient = vec2(
      textureLodOffset(tubeField,uv,0.,ivec2(-1,0)).r-textureLodOffset(tubeField,uv,0.,ivec2(1,0)).r,
      textureLodOffset(tubeField,uv,0.,ivec2(0,1)).r-textureLodOffset(tubeField,uv,0.,ivec2(0,-1)).r
    )*(.5*tubeFrame.z*float(textureSize(tubeField,0).x));
    float disturbed = smoothstep(.001,.162,1.3*length(gradient)+1.8*abs(wake.r)+wake.g+.18*wake.b);
    float weight = contact*disturbed*(1.-smoothstep(.37,.49,rim))*smoothstep(.51,.96,coast);
    vec3 surface = normalize(vec3(gradient.x,1.,gradient.y));
    vec3 incoming = toLamp*mat3(viewMatrix);
    float foam = smoothstep(.02,1.25,wake.g+.38*wake.b);
    float diffuse = mix(smoothstep(-.28,1.19,dot(surface,incoming)),max(0.,incoming.y),.25+.27*foam);
    float specular = pow(max(0.,dot(reflect(normalize(ray),surface),incoming)),16.);
    float illumination = mix(.71,.89,foam)*diffuse+specular*(1.24-1.03*foam);
    return mix(original,illumination,weight);
  }
`;

export const riverUniforms = {
  riverCurrent: { value: null as THREE.Texture | null },
  riverPrevious: { value: null as THREE.Texture | null },
  riverDepth: { value: null as THREE.DepthTexture | null },
  riverInverse: { value: new THREE.Matrix4() },
  riverCurrentMatrix: { value: new THREE.Matrix4() },
  riverPreviousMatrix: { value: new THREE.Matrix4() },
  riverCurrentHull: { value: new THREE.Vector4() },
  riverPreviousHull: { value: new THREE.Vector4() },
  riverHull: { value: new THREE.Vector4() },
  riverBlend: { value: 1 },
  riverTime: { value: 0 },
  riverWind: { value: .5 },
  riverFilterScale: { value: 1 },
};

export const riverOptics = /* glsl */`
  uniform sampler2D riverCurrent, riverPrevious, riverDepth;
  uniform mat4 riverInverse;
  uniform mat4 riverCurrentMatrix, riverPreviousMatrix;
  uniform vec4 riverCurrentHull, riverPreviousHull, riverHull;
  uniform float riverBlend, riverTime, riverWind, riverFilterScale;

  float resolvedBand(vec2 k, vec2 dx, vec2 dy) {
    vec2 phase = vec2(dot(k,dx),dot(k,dy));
    return exp2(-.07*dot(phase,phase));
  }

  vec2 riverWindSlope(vec2 p) {
    vec2 dx = dFdx(p)*riverFilterScale, dy = dFdy(p)*riverFilterScale;
    vec2 a = vec2(.21,-.15), b = vec2(-.12,-.42), c = vec2(.72,.24), d = vec2(.104,.078);
    float bend = .85*sin(dot(p,vec2(.041,.028))-riverTime*.22);
    float gust = sin(dot(p,vec2(.092,-.173))+riverTime*.73)+.48*sin(dot(p,vec2(.24,.31))-riverTime*.62);
    vec2 slope = a*.13*cos(dot(a,p)-riverTime*1.58+bend)*resolvedBand(a,dx,dy);
    slope += b*.090*cos(dot(b,p)-riverTime*2.06-.74*bend)*resolvedBand(b,dx,dy);
    slope += c*.051*cos(dot(c,p)-riverTime*2.7+bend)*resolvedBand(c,dx,dy);
    slope += d*.11*cos(dot(d,p)-riverTime*1.12-.6*bend)*resolvedBand(d,dx,dy);
    vec2 e = vec2(-1.62,.52), f = vec2(-2.54,-.62);
    slope += e*.038*cos(dot(e,p)-riverTime*4.08+1.7*bend+.82*gust)*resolvedBand(e,dx,dy);
    slope += f*.018*cos(dot(f,p)-riverTime*5.1-bend-.91*gust)*resolvedBand(f,dx,dy);
    return slope * sqrt(riverWind);
  }

  float reflectionTravel(vec3 hit, vec3 ray, float reach) {
    vec4 clip = riverCurrentMatrix*vec4(hit+ray*max(1.,reach*.68),1.);
    vec2 uv = .5+.5*clip.xy/max(.001,clip.w);
    vec2 edge = smoothstep(vec2(0.),vec2(.04),min(uv,1.-uv));
    uv = clamp(uv,.001,.999);
    float depth = textureLod(riverDepth,uv,0.).r;
    vec4 wall = riverInverse*vec4(uv*2.-1.,depth*2.-1.,1.);
    vec3 point = wall.xyz/max(.00001,wall.w);
    float distanceAlongRay = clamp(dot(point-hit,ray),.1,1600.);
    float solid = (1.-smoothstep(.99998,1.,depth))*edge.x*edge.y;
    return mix(1600.,distanceAlongRay,solid);
  }

  vec4 sampleRiver(sampler2D image, mat4 matrix, vec4 hull, vec3 hit, vec3 offset, float local, float lod) {
    hit += offset;
    vec2 delta = hit.xz-riverHull.xy;
    vec2 spin = vec2(dot(riverHull.zw,hull.zw),riverHull.z*hull.w-riverHull.w*hull.z);
    vec2 posed = hull.xy + mat2(spin.x,spin.y,-spin.y,spin.x)*delta;
    hit.xz = mix(hit.xz,posed,local);
    vec4 clip = matrix*vec4(hit,1.);
    vec2 uv = .5 + .5*clip.xy/max(.001,clip.w);
    vec2 border = smoothstep(vec2(.002),vec2(.064),min(uv,1.-uv));
    vec2 texel = uv * vec2(textureSize(image,0));
    vec2 dx = dFdx(texel), dy = dFdy(texel);
    float projectedLod = .5 * log2(max(1.,max(dot(dx,dx),dot(dy,dy))));
    vec4 sampleColour = textureLod(image,clamp(uv,.002,.998),max(lod,min(lod+3.05,projectedLod*.90)));
    sampleColour.a = clamp(sampleColour.a,0.,1.);
    return sampleColour * (border.x*border.y*smoothstep(.01,.15,clip.w));
  }

  vec4 riverReflection(vec3 hit, vec3 skin, vec3 facing, float rough, float footprint) {
    vec3 planarRay = vec3(-facing.x,facing.y,-facing.z);
    vec3 ray = reflect(-facing,skin);
    ray.y = mix(ray.y,abs(ray.y)*.46,1.-smoothstep(-.09,.0,ray.y));
    ray = normalize(ray);
    vec2 hullDelta = hit.xz-riverHull.xy;
    float reach = distance(hit,cameraPosition);
    float approach = clamp(-dot(hullDelta,planarRay.xz),0.,10.);
    float local = (1.-smoothstep(1.35,3.,length(hullDelta+approach*planarRay.xz)))*(1.-smoothstep(5.,12.,length(hullDelta)));
    float travel = reflectionTravel(hit,ray,reach);
    float path = mix(travel,max(.28,approach),local);
    vec3 offset = ray*path;
    float lod = clamp(.34+log2(1.+rough*rough*48.+min(5.,footprint)*.57),.6,4.3);
    vec4 a = sampleRiver(riverPrevious,riverPreviousMatrix,riverPreviousHull,hit,offset,local,lod);
    vec4 b = sampleRiver(riverCurrent,riverCurrentMatrix,riverCurrentHull,hit,offset,local,lod);
    return mix(a,b,riverBlend);
  }

  float riverFresnel(vec3 facing, vec3 skin, float roughness) {
    float grazing = 1.-clamp(dot(facing,skin),0.,1.);
    return .0204+(.9796-.22*roughness)*pow(grazing,5.);
  }

  vec3 riverGlints(vec3 light) {
    float peak = max(light.r,max(light.g,light.b));
    return light/(1.+max(0.,peak-1.)*.105);
  }

  vec3 riverSpecular(vec3 environment, vec4 capture, float fresnel) {
    return environment*(1.-capture.a) + capture.rgb*fresnel;
  }
`;

export function createRiverReflection() {
  const captures = [0,1].map(() => createPlanarReflection(0, 1024, 576, 0, 1.34));
  const lastEye = new THREE.Vector3(), lastView = new THREE.Quaternion();
  let current = 0, last = -Infinity;
  const u = riverUniforms;
  function reset() {
    last = -Infinity;
    u.riverDepth.value = u.riverCurrent.value = u.riverPrevious.value = null;
  }
  function cameraCut(eye: THREE.PerspectiveCamera, time: number) {
    return !Number.isFinite(last) || time < last || lastEye.distanceToSquared(eye.position) > 81 || Math.abs(lastView.dot(eye.quaternion)) < .95;
  }
  return {
    due: (eye: THREE.PerspectiveCamera, time: number) => time - last >= interval || cameraCut(eye, time),
    update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.PerspectiveCamera, surface: number, time: number) {
      const elapsed = time-last;
      const cut = cameraCut(eye, time);
      if (cut || elapsed >= interval) {
        const previous = captures[current];
        current = 1-current;
        const next = captures[current];
        u.riverDepth.value = u.riverCurrent.value = u.riverPrevious.value = null;
        next.update(renderer,scene,eye,surface,time);
        const prior = cut ? next : previous;
        u.riverPrevious.value = prior.uniforms.mirrorImage.value;
        u.riverPreviousMatrix.value.copy(prior.uniforms.mirrorMatrix.value);
        u.riverPreviousHull.value.copy(cut ? u.riverHull.value : u.riverCurrentHull.value);
        u.riverDepth.value = next.uniforms.mirrorDepth.value;
        u.riverInverse.value.copy(next.uniforms.mirrorInverse.value);
        u.riverCurrent.value = next.uniforms.mirrorImage.value;
        u.riverCurrentMatrix.value.copy(next.uniforms.mirrorMatrix.value);
        u.riverCurrentHull.value.copy(u.riverHull.value);
        lastEye.copy(eye.position); lastView.copy(eye.quaternion); last = time;
      }
      u.riverBlend.value = THREE.MathUtils.smoothstep(time-last,0,interval);
    },
    reset, targets: captures.map(capture => capture.target),
    dispose() { reset(); for (const capture of captures) capture.dispose(); },
  };
}
