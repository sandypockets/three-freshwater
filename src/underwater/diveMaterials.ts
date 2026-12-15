import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { wavesGLSL, waveUniforms } from '../waves/diveWaves';

export const diveLight = {
  time: { value: 0 },
  level: { value: 0 },
  day: { value: 1 },
  haze: { value: new THREE.Color() },
  extinction: { value: 0.06 },
  sun: { value: new THREE.Vector3(-0.32, 0.88, -0.26) },
  bedMix: { value: 0 },
  lampAt: { value: new THREE.Vector3() },
  lampAim: { value: new THREE.Vector3() },
  lampOn: { value: 0 },
};
export const scattering = `
  uniform vec3 diveHaze;
  uniform float extinction;
  uniform vec3 diveSun,lampAt,lampAim;
  uniform float lampOn;
  float shaftField(vec2 p){
    p+=vec2(sin(p.y*.39+diveTime*.085),cos(p.x*.52-diveTime*.061))*1.12;
    float group=.51+.49*cos(p.x*.47+p.y*.34+.87*sin(p.y*.57-p.x*.21));
    float vein=1.-abs(sin(p.x*1.52+p.y*.62+.78*cos(p.y*1.41)));
    return group*vein*vein*(.46+.54*group);
  }
  vec3 waterPath(vec3 light, vec3 endpoint) {
    vec3 ray=endpoint-cameraPosition;
    float distanceToEye=max(.001,length(ray)),span=min(46.,distanceToEye);
    vec3 heading=ray/distanceToEye;
    vec3 stepRay=heading*span*.125;
    vec3 sampleAt=cameraPosition+.5*stepRay;
    float shafts=0.,beam=0.;
    for(int j=0;j<8;j++){
      float deep=max(0.,diveLevel-sampleAt.y);
      vec2 entry=sampleAt.xz+deep*diveSun.xz/max(.4,diveSun.y);
      shafts+=shaftField(entry*.79)*exp(-deep*.12-float(j)*span*.018);
      if(lampOn!=0.){
        vec3 lampRay=sampleAt-lampAt;
        float along=dot(lampRay,lampAim);
        float cone=length(lampRay-lampAim*along)/max(.22,along);
        beam+=(1.-smoothstep(.08,.43,cone))*smoothstep(.1,.8,along)*exp(-max(0.,along)*.32);
      }
      sampleAt+=stepRay;
    }
    float D=distanceToEye*extinction;
    vec3 through=exp(-vec3(1.17,.84,1.38)*D*(.44+.22*D));
    float lift=smoothstep(-.6,.68,heading.y);
    float glow=.32+.77*pow(max(0.,dot(heading,diveSun)),2.);
    vec3 fog=diveHaze*mix(.57,1.26,lift);
    vec3 rays=diveDay*vec3(.47,.64,.48)*shafts*span*.006*glow;
    return light*through + fog*(1.-through) + rays + lampOn*vec3(.51,.51,.39)*beam*span*.004;
  }
`;
const patterns = `
  uniform float diveLevel, diveDay;
  varying vec3 diveWorld;
  ${wavesGLSL}
  ${scattering}
  float causticAt(vec2 uv,float time){
    float slice=mod(time*10.,64.);
    return mix(texture(rippleFrames,vec3(uv,floor(slice))).b,texture(rippleFrames,vec3(uv,mod(floor(slice)+1.,64.))).b,fract(slice))/.27;
  }
  float sunlight(vec2 p,float depth) {
    vec2 shift=longWave(p).yz*(.12+.15*min(depth,4.));
    float first=causticAt(windUV(p+shift),diveTime);
    float second=causticAt(mat2(.82,-.57,.57,.82)*p/5.3+shift,diveTime*.73+1.6);
    return (mix(first,second,.40)-1.)*sqrt(waveStrength);
  }
`;
export function wetMaterial(params: THREE.MeshStandardMaterialParameters, animation = '', colourDetail = '') {
  const mat = new THREE.MeshStandardMaterial(params);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      ...waveUniforms,
      diveTime: diveLight.time,
      diveLevel: diveLight.level,
      diveDay: diveLight.day,
      diveHaze: diveLight.haze,
      extinction: diveLight.extinction,
      diveSun: diveLight.sun,
      lampAt: diveLight.lampAt,
      lampAim: diveLight.lampAim,
      lampOn: diveLight.lampOn,
      bedMix: diveLight.bedMix,
    });
    shader.vertexShader =
      'varying vec3 diveWorld; uniform float diveTime;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + animation).replace(
        '#include <project_vertex>',
        `
        vec4 divePoint = vec4(transformed,1.);
        #ifdef USE_INSTANCING
          divePoint = instanceMatrix * divePoint;
        #endif
        diveWorld = (modelMatrix * divePoint).xyz;
        #include <project_vertex>
      `,
      );
    shader.fragmentShader =
      patterns +
      'uniform float bedMix;\n' +
      shader.fragmentShader
        .replace('#include <map_fragment>', '#include <map_fragment>\n{\n' + colourDetail + '\n}')
        .replace(
          '#include <opaque_fragment>',
          `
        float deep = max(0., diveLevel - diveWorld.y);
        vec2 spot = diveWorld.xz + deep*diveSun.xz/max(.4,diveSun.y);
        float ripple = sunlight(spot,deep);
        outgoingLight *= exp(-deep * vec3(.042,.018,.013));
        outgoingLight += reflectedLight.directDiffuse * vec3(.77,.82,.65) * ripple * diveDay * exp(-deep*.17);
        outgoingLight /= 1. + .48*max(max(outgoingLight.r,outgoingLight.g),outgoingLight.b);
        outgoingLight = waterPath(outgoingLight, diveWorld);
        #include <opaque_fragment>
      `,
        );
  };
  mat.fog = false;
  mat.customProgramCacheKey = () => animation + '|' + colourDetail;
  return mat;
}

export function waterVolume() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      diveDay: diveLight.day,
      diveLevel: diveLight.level,
      diveTime: diveLight.time,
      diveHaze: diveLight.haze,
      diveSun: diveLight.sun,
      extinction: diveLight.extinction,
      lampAt: diveLight.lampAt,
      lampAim: diveLight.lampAim,
      lampOn: diveLight.lampOn,
    },
    vertexShader: `varying vec3 world;
      void main(){
        world=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
        #ifdef USE_REVERSED_DEPTH_BUFFER
          gl_Position.z=0.;
        #else
          gl_Position.z=gl_Position.w;
        #endif
      }`,
    fragmentShader: `varying vec3 world;uniform float diveDay,diveLevel,diveTime;${scattering}
      void main(){gl_FragColor=vec4(waterPath(diveHaze,world),1.);
      #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(75, 24, 12), m);
  mesh.renderOrder = 2;
  return mesh;
}

export type DiveTextureLoader = (url: string) => THREE.Texture;

export function bedTextures(load: DiveTextureLoader) {
  const texture = (file: string, colour = false) => {
    const t = load(`${assetRoot}/textures/${file}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    if (colour) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return {
    gravel: texture('riverbed_diff', true),
    gravelNormal: texture('riverbed_nor'),
    gravelRoughness: texture('riverbed_rough'),
    rock: texture('rock_diff', true),
    relief: texture('rock_nor'),
    stone: texture('limestone_diff', true),
  };
}
