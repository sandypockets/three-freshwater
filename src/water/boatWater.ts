import { pontoonOcclusion } from '../wakes/pontoonWake';
import { reflectPontoonWake } from '../boating/pontoonFinish';
import { createHullDisplacement } from '../wakes/boatDisplacement';
import * as THREE from 'three';
import type { Boat } from '../boating/boat';
import type { Wake } from '../wakes/boatWake';
import { createFoamFlow, foamSampling } from '../wakes/boatFoamFlow';
import { createBoatDisturbance } from '../wakes/boatDisturbance';
import { gridCentre, type createSurfaceGrid } from './boatSurfaceGrid';
import { boatWaves } from '../waves/boatSwell';
import { createSpindrift } from '../wakes/boatSpindrift';
import { createBoatWaveField } from '../wakes/boatWaveField';
import { loadWaves, waveUniforms } from '../waves/diveWaves';
import { createRiverReflection, riverOptics, riverUniforms, stableWaterShadows } from '../reflections/boatReflection';
import { reflectScenery } from '../reflections/streetReflections';
import { boatMaskUV, boatWaterPatch, patchHullWater } from './surfaces';

const motorReach = 144, detailReach = 12, maskReach = 226, depthSize = 80;
const sternFocus = 4.88;
const fieldSampling = /* glsl */`
  uniform sampler2D boatField, detailField;
  uniform vec4 boatPatch, fieldCentres;
  uniform float fieldReach;
  vec2 fieldUV(vec2 p,vec2 centre,float reach) { return (p-centre)*vec2(1.,-1.)/(2.*reach)+.5; }
  float detailWeight(vec2 p) {
    vec2 edge=abs(p-fieldCentres.zw);
    return 1.-smoothstep(8.5,11.7,max(edge.x,edge.y));
  }
  vec4 fieldAt(vec2 p) {
    float detail=detailWeight(p);
    if (detail>=1.) return texture2D(detailField,fieldUV(p,fieldCentres.zw,12.));
    vec2 uv=fieldUV(p,fieldCentres.xy,fieldReach), edge=abs(uv-.5);
    vec4 broad=texture2D(boatField,uv)*(1.-smoothstep(.40,.499,max(edge.x,edge.y)));
    if (detail<=0.) return broad;
    return mix(broad,texture2D(detailField,fieldUV(p,fieldCentres.zw,12.)),detail);
  }
  float displacementFade(float r) { return 1.-smoothstep(92.,136.,r); }
`;

const fieldSlopes = `
  vec2 fieldGradient(sampler2D source,vec2 p,vec2 centre,float reach,float offset) {
    vec2 dx=vec2(offset,0.);
    float across=textureLod(source,fieldUV(p+dx,centre,reach),0.).r-textureLod(source,fieldUV(p-dx,centre,reach),0.).r;
    float along=textureLod(source,fieldUV(p+dx.yx,centre,reach),0.).r-textureLod(source,fieldUV(p-dx.yx,centre,reach),0.).r;
    return vec2(across,along)/(2.*offset);
  }
  vec2 wakeSlope(vec2 p) {
    vec2 local=abs(p-fieldCentres.zw);
    float boundary=max(local.x,local.y);
    float offset=mix(fieldReach/512.,.0625,detailWeight(p));
    if (boundary < 8.49-offset) return fieldGradient(detailField,p,fieldCentres.zw,12.,offset);
    vec2 edge=abs(p-fieldCentres.xy);
    if (boundary > 11.71+offset && max(edge.x,edge.y)+offset < .8*fieldReach-.01)
      return fieldGradient(boatField,p,fieldCentres.xy,fieldReach,offset);
    vec2 dx=vec2(offset,0.);
    return vec2(fieldAt(p+dx).r-fieldAt(p-dx).r,fieldAt(p+dx.yx).r-fieldAt(p-dx.yx).r)/(2.*offset);
  }
`;

export function createBoatWater(scene: THREE.Scene, wake: Wake, overlay: number, grid: ReturnType<typeof createSurfaceGrid>, bottom: THREE.Texture) {
  const { trail, contact, pontoon, eddies, impacts } = wake.sources;
  const field = createBoatWaveField(trail,contact,eddies,impacts,pontoon);
  const ripples = createBoatDisturbance(field.detail,detailReach);
  const compact = window.matchMedia('(max-width: 540px), (max-height: 540px)').matches;
  const displacement = createHullDisplacement(compact);
  const mirror = createRiverReflection();
  const mask = new THREE.WebGLRenderTarget(1024,1024,{depthBuffer:false, minFilter:THREE.LinearFilter, magFilter:THREE.LinearFilter});
  const maskScene = new THREE.Scene();
  const level = {value:0};
  const heights = new Uint8Array(depthSize*depthSize);
  const depths = new THREE.DataTexture(heights,depthSize,depthSize,THREE.RedFormat);
  depths.magFilter = depths.minFilter = THREE.LinearFilter;
  const stencil = new THREE.ShaderMaterial({
    uniforms: { level, depths:{value:depths} }, side:THREE.DoubleSide, depthTest:false, depthWrite:false,
    vertexShader:`
      varying float height;
      void main() {
        vec4 p = modelMatrix*vec4(position,1.);
        height = p.y;
        gl_Position = projectionMatrix*viewMatrix*p;
      }`,
    fragmentShader:`
      uniform float level;
      uniform sampler2D depths;
      varying float height;
      void main() {
        if (abs(height-level)>.20) discard;
        float depth = texture2D(depths,gl_FragCoord.xy/vec2(${mask.width}.,${mask.height}.)).r;
        gl_FragColor = vec4(1.,depth,0.,1.);
      }`,
  });
  const uniforms = {
    pontoonWake:{value:false}, pontoonSpeed:pontoon.speed, wetTubes:{value:pontoon.sections}, sprayLight:impacts.material.uniforms.light,
    ...riverUniforms, hasWake:impacts.material.uniforms.hasWake, washFrame:{value:new THREE.Vector4()}, washPower:{value:0}, rippleFrames:waveUniforms.rippleFrames, waveStrength:{value:.5}, surfaceDrift:{value:.18},
    diveTime:{value:0}, fieldReach:{value:motorReach}, boatField:{value:field.target.texture}, detailField:{value:field.detail.texture}, fieldCentres:{value:new THREE.Vector4()}, boatPatch:boatWaterPatch.frame,
    boatMask:{value:mask.texture}, boatMaskFrame:boatWaterPatch.maskFrame, bedPhoto:{value:bottom},
    foamMap:(trail.material as THREE.ShaderMaterial).uniforms.foamMap,
    bubbles:(trail.material as THREE.ShaderMaterial).uniforms.bubbles, spectrumReady:{value:0},
  };
  const flow = createFoamFlow({...uniforms,...displacement.uniforms},fieldSampling,compact);
  const spindrift = createSpindrift({...uniforms,...flow.uniforms,channels:{value:pontoon.channels}},fieldSampling,impacts.material);
  const material = new THREE.MeshStandardMaterial({roughness:.092,metalness:0,transparent:true,depthWrite:true,envMapIntensity:1.4});
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,uniforms,flow.uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>',`#include <common>
      ${fieldSampling}
      ${boatWaves}
      uniform bool pontoonWake;
      uniform vec4 riverHull;
      uniform float spectrumReady;
      uniform sampler2D bubbles;
      float surfaceLift(vec2 p,float r) {
        vec4 wake = fieldAt(p);
        vec2 parcel;
        float squeeze;
        vec3 swell = riverSwell(p,parcel,squeeze);
        float chop = 0.;
        if (spectrumReady>0. && r<47.) {
          float mask = smoothstep(1.3,3.6,r)*(1.-smoothstep(12.,47.,r));
          float energy = spectrumReady*mask*(1.-.6*clamp(wake.a,0.,1.));
          float wind = riverGust(p);
          float cap = windSea(parcel,1.,wind).x*(.46+.64*wind);
          cap += rippleHeight(parcel,wind)*.78*(1.-smoothstep(5.,16.,r));
          chop = cap*energy;
        }
        if (r<21. && wake.g>.08) {
          float boil = textureLod(bubbles,p*.38+vec2(.13,-.18)*diveTime,1.).g-.5;
          float churn = smoothstep(.08,1.4,wake.g)*(1.-smoothstep(9.,21.,r));
          if (pontoonWake) {
            vec2 jet = p-riverHull.xy+${sternFocus}*riverHull.zw;
            float foam = (1.-smoothstep(1.47,2.86,length(jet)))*smoothstep(.16,.94,wake.a);
            vec2 grain = textureLod(bubbles,p*.55+vec2(.21,-.14)*diveTime,1.5).gb-vec2(.5,.38);
            float chopJet = textureLod(bubbles,p*.88-grain*.18,1.93).g-.5;
            chop += churn*foam*(.069*grain.x+.041*chopJet+.04*grain.y-.027*boil);
          }
          chop += boil*.096*churn;
        }
        return (swell.x+wake.r+chop)*displacementFade(r);
      }
      `).replace('#include <begin_vertex>',`#include <begin_vertex>
        vec2 p = (modelMatrix*vec4(transformed,1.)).xz;
        float r = distance(p,boatPatch.xy);
        if (r<136.) transformed.y += surfaceLift(p,r);
        transformed.y += .085*smoothstep(92.,130.,r);`);
    shader.fragmentShader = stableWaterShadows(shader.fragmentShader).replace('#include <common>',`#include <common>
      ${fieldSampling}
      ${fieldSlopes}
      ${boatWaves}
      ${riverOptics}
      ${pontoonOcclusion}
      ${foamSampling}
      uniform float spectrumReady, pontoonSpeed;
      uniform bool pontoonWake;
      uniform vec3 sprayLight;
      uniform sampler2D boatMask,bedPhoto,bubbles,foamMap;
      uniform vec2 boatMaskFrame;
      ${boatMaskUV}`)
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec2 p = vFreshwaterWorld.xz;
        float r = distance(p,boatPatch.xy);
        vec2 chart = texture2D(boatMask,boatMaskUV(p)).rg;
        float coast = chart.r;
        if (r > 195. || coast < .51) discard;
        vec4 wake = fieldAt(p);
        vec4 driftFoam = residualFoam(p);
        float whiteWater = 0., aeratedWake = 0.;
        if (pontoonWake && r<21.) {
          vec2 arm = p-riverHull.xy;
          float aft = -dot(arm,riverHull.zw);
          float span = abs(dot(arm,vec2(-riverHull.w,riverHull.z)));
          whiteWater = smoothstep(2.1,6.4,pontoonSpeed)*smoothstep(2.45,3.46,aft)*(1.-smoothstep(10.,21.,r));
          aeratedWake = whiteWater*(1.-smoothstep(1.51,2.89,span))*(1.-smoothstep(5.1,9.,aft));
          driftFoam.rg *= 1.-.72*aeratedWake*(1.-smoothstep(.29,1.57,wake.g));
        }
        float fresh = min(1.,wake.g*.64);
        wake.g = driftFoam.r + wake.g*(.61-.31*min(1.,driftFoam.r));
        wake.b = driftFoam.g + .45*wake.b;
        wake.a = max(wake.a,.54*driftFoam.r+.19*driftFoam.g);
        float footprint = max(length(dFdx(p)),length(dFdy(p)))*riverFilterScale;
        float gust = riverGust(p);
        vec2 parcel;
        float squeeze;
        vec3 swell = riverSwell(p,parcel,squeeze);
        vec2 slope = swell.yz*(1.-smoothstep(.3,2.,footprint));
        float crest = smoothstep(-.072,.105,swell.x+wake.r);
        float exposure = smoothstep(.12,.67,waveStrength);
        float breeze = exposure*gust;
        float textureHeight = 0.;
        float swept = smoothstep(.035,.87,wake.a);
        vec2 windChop = vec2(0.);
        float windFoam = 0.;
        if(spectrumReady>0. && footprint<3.2) {
          float compression = clamp(squeeze,-.35,.45);
          float rough = .61+.72*gust+compression*.98;
          vec2 capillary = fineSlope(parcel,footprint,gust);
          vec3 band = windSea(parcel,log2(max(1.,footprint*12.6)),gust);
          windChop = band.yz;
          textureHeight = band.x*(.46+.64*gust);
          float streak = smoothstep(.26,.83,windNoise(windBasis*p*vec2(.73,3.1)+vec2(-.67,.13)*diveTime));
          float steep = smoothstep(.096,.214,.46*swell.x+textureHeight+.41*compression+.18*length(windChop));
          steep *= .41+.89*streak;
          windFoam = steep*steep*breeze*smoothstep(.47,.94,gust)*(1.-swept);
          slope += (capillary*rough+windChop*(.48+.56*gust+compression)*exposure)*(1.-.66*swept)*spectrumReady;
        }
        vec2 broadWind = riverWindSlope(p)*mix(.38,1.,smoothstep(18.,91.,r));
        slope = mix(slope+broadWind,broadWind,smoothstep(62.,154.,r));
        vec2 waveSlope = wakeSlope(p);
        slope += waveSlope;
        slope *= 1.+.30*breeze*(crest-.4);
        if (swept>.01) {
          vec2 turbulence = textureLod(bubbles,p*.47+vec2(.12,-.084)*diveTime,log2(max(1.,footprint*90.))).gb;
          slope += (turbulence-vec2(.5,.38))*.44*swept;
        }
        float depth = chart.g*16./coast;
        vec3 facing = normalize(cameraPosition-vFreshwaterWorld);
        vec3 skin = normalize(vec3(-slope.x,1.,-slope.y));
        vec3 transmitted = refract(-facing,skin,.7502);
        float path = min(22.,depth/max(.25,-transmitted.y));
        float scatter = smoothstep(-.12,.16,.72*swell.x+textureHeight+.10*(gust-.5));
        float hullShade = 0.;
        if (pontoonWake && r<5.2) hullShade = pontoonShade(p);
        if (cockpitActive && r<4.8) {
          vec3 local = (cockpitLocal*vec4(vFreshwaterWorld,1.)).xyz;
          float width = .98-.73*smoothstep(.46,2.98,local.x);
          float hull = max(abs(local.z)-width,max(local.x-2.67,-2.81-local.x));
          float motor = length((local.xz+vec2(3.57,0.))*vec2(.66,1.))-.20;
          hullShade = (1.-smoothstep(-.19,.68,min(hull,motor)))*smoothstep(-.71,.03,local.y);
        }
        float backlit = 0.;
        #if NUM_DIR_LIGHTS > 0
          vec3 sunlight = inverseTransformDirection(directionalLights[0].direction,viewMatrix);
          backlit = pow(max(0.,dot(-facing,normalize(sunlight+skin*.18))),3.);
        #endif
        vec3 silt = mix(vec3(.006,.016,.019),vec3(.027,.066,.062),.12+.72*scatter+.16*gust);
        silt = mix(silt,vec3(.021,.039,.032),smoothstep(68.,136.,r));
        vec3 stone = texture2D(bedPhoto,(p+transmitted.xz*path)*.67).rgb;
        float aeration = max(0.,wake.b);
        float submerged = 0.;
        if (r<95. && aeration+swept>.008) {
          vec2 refracted = p+transmitted.xz*(.28+.21*min(1.,aeration));
          vec4 plume = fieldAt(refracted);
          float cloud = plume.b*.45+residualFoam(refracted).g;
          float pockets = textureLod(foamMap,refracted*.39+vec2(.052,-.027)*diveTime,log2(max(1.,footprint*380.))).r;
          submerged = (1.-exp(-cloud*1.58))*(.38+.62*pockets);
          submerged *= smoothstep(.008,.16,aeration+swept);
        }
        aeration = min(1.,aeration);
        vec2 drift = vec2(.014,-.009)*diveTime;
        vec2 curl = vec2(texture2D(bubbles,p*.084+drift*.43).g,texture2D(bubbles,p*.11-drift*.33+.41).g)-.5;
        float breaking = smoothstep(.045,.29,wake.r)*fresh;
        vec2 pull = waveSlope/(.55+length(waveSlope));
        vec2 carried = driftFoam.ba*mix(1.,.29/(1.+.53*length(driftFoam.ba)),whiteWater);
        vec2 transported = p-carried;
        float roll = (vFreshwaterWorld.y-boatPatch.z)*whiteWater;
        vec2 filaments = mix(parcel,transported,swept)+curl*mix(.54,.147,whiteWater)+mix(.16,.023,whiteWater)*breaking*pull;
        mat2 riverFootprint = mat2(dFdx(p),dFdy(p));
        mat2 foamFootprint = mat2(dFdx(filaments),dFdy(filaments));
        float area = abs(determinant(foamFootprint))/max(1.e-9,abs(determinant(riverFootprint)));
        float strain = 1.-smoothstep(.21,.63,area)+smoothstep(1.7,3.4,area);
        vec2 fragments = parcel+curl*mix(.51,.092,whiteWater)-carried*mix(.28,.67,whiteWater);
        float coarse = mix(texture2D(foamMap,filaments*.244).r,texture2D(foamMap,fragments*.35).r,.82*strain);
        mat2 rotateFoam = mat2(.78,.63,-.63,.78);
        vec2 cap = rotateFoam*mix(fragments,filaments,.41)+roll*vec2(.37,.18);
        float fine = texture2D(foamMap,cap*.58+curl*mix(.17,.036,whiteWater)).r;
        float cover = 1.-exp(-1.52*max(0.,wake.g+windFoam*.82));
        float beads = texture2D(foamMap,rotateFoam*fragments*1.94+curl*mix(.54,.084,whiteWater)+roll*vec2(-.79,1.31)).r;
        if (aeratedWake>.01 && cover>.02) {
          vec2 tilt = abs(waveSlope);
          vec2 flank = tilt*tilt;
          vec2 skinUV = transported+curl*.116;
          float layer = log2(max(1.,footprint*392.));
          float alongX = textureLod(foamMap,vec2(skinUV.y,roll+.18*skinUV.x)*.39,layer).r;
          float alongZ = textureLod(foamMap,vec2(skinUV.x,roll-.18*skinUV.y)*.39,layer).r;
          float folded = (.46*coarse+dot(flank,vec2(alongX,alongZ)))/(.46+flank.x+flank.y);
          coarse = mix(coarse,folded,aeratedWake);
        }
        float lace = coarse*.65+fine*.28+.07*beads;
        float eruption = smoothstep(.54,1.,fresh)*smoothstep(.065,.72,wake.a);
        float jets = texture2D(foamMap,transported*.72+curl*mix(.24,.053,whiteWater)+roll*vec2(.36,-.72)).r;
        float streamed = eruption*(1.-smoothstep(5.,11.,r));
        lace += streamed*.34*(jets-.49);
        float foam = 0.;
        if (whiteWater<1.) {
          float threshold = mix(.81,.345,cover);
          float fringe = smoothstep(.31,.76,beads)*smoothstep(.29,.78,fine);
          float cells = smoothstep(threshold-.085,threshold+.115,lace);
          foam = cells*(.29+.75*lace)*smoothstep(.015,.29,cover);
          foam = mix(foam,.41+.69*fine,smoothstep(.78,.99,cover)*.47);
          foam += (1.-foam)*streamed*(.43+.52*jets);
          foam = min(1.,foam+.23*fringe*cover+.12*breaking*lace);
          float foamEdge = cover*(1.-cover)*4.;
          float flecks = smoothstep(.58,.82,beads+.22*(coarse-.5));
          foam += (1.-foam)*foamEdge*flecks*.54;
        }
        float bubblesAtSurface = .46*coarse+.32*fine+.22*beads;
        vec2 pocketSlope = vec2(dFdx(bubblesAtSurface),dFdy(bubblesAtSurface));
        if (whiteWater>.0) {
          float air = clamp(.64*cover+.36*fresh,0.,1.);
          float filigree = bubblesAtSurface+.14*(jets-.46);
          float ridge = smoothstep(-.046,.17,wake.r+textureHeight);
          float pockets = smoothstep(.617,.91,filigree+.41*air+.148*ridge);
          float fleck = smoothstep(.53,.72,beads+.17*(fine-.44));
          float film = .11*air+.94*pockets+.32*fleck*(1.-pockets);
          float sweptFoam = clamp(film*(.29+.85*air+.16*ridge),0.,1.)*smoothstep(.014,.28,cover);
          foam = mix(foam,sweptFoam,whiteWater);
          float det = determinant(riverFootprint);
          vec2 dx = riverFootprint[0], dy = riverFootprint[1];
          vec2 bubblesSlope = mat2(dy.y,-dy.x,-dx.y,dx.x)*pocketSlope*sign(det);
          bubblesSlope *= .013/(max(1.e-8,abs(det))+.017*length(bubblesSlope));
          float relief = whiteWater*cover*(1.-smoothstep(.012,.084,footprint));
          skin = normalize(skin-relief*vec3(bubblesSlope.x,0.,bubblesSlope.y));
        }
        float whitecap = smoothstep(.015,.29,wake.r);
        float fold = clamp(.6+.32*(fine-.5)-.48*length(waveSlope),0.,1.);
        float lip = smoothstep(.04,.34,wake.r+textureHeight+.55*swell.x);
        float windLip = smoothstep(.048,.19,swell.x+textureHeight+.25*squeeze);
        float thin = lip*(1.-foam)+(scatter*.17+.41*windLip)*(1.-swept);
        vec3 under = mix(silt,stone*.61,exp(-path*vec3(.49,.37,.61)));
        vec3 cloudy = mix(vec3(.033,.106,.098),vec3(.191,.368,.341),.38*coarse+.62*smoothstep(.23,.86,lace));
        under *= 1.-.30*smoothstep(.0,.14,-wake.r)-.14*smoothstep(.025,.16,-swell.x-textureHeight);
        under += vec3(.012,.054,.049)*whitecap*(.37+fold);
        under += vec3(.051,.17,.133)*thin*(.23+.83*backlit);
        under *= 1.-hullShade*.53;
        under = mix(under,vec3(.074,.256,.222),submerged*(1.-.44*whiteWater));
        under = mix(under,cloudy,smoothstep(.016,.95,aeration)*(.50+.42*coarse)*(1.-.54*whiteWater));
        float froth = (.16+.52*fine+.44*beads)*(.75+.21*fold+.26*whitecap+.21*breaking);
        froth += .28*streamed*jets+.18*smoothstep(.48,.8,lace)*foam;
        froth *= 1.-.22*smoothstep(.10,.43,-wake.r+.29*length(waveSlope));
        float porous = (.52*coarse+.48*beads-.5)*foam;
        vec2 foamSlope = vec2(fine-.48,beads-.48)*.56+curl*.31;
        skin = normalize(skin+vec3(foamSlope.x,porous*.32,foamSlope.y)*foam);
        diffuseColor.rgb = mix(under,vec3(.87,.95,.98)*froth,foam);
        diffuseColor.a = (1.-smoothstep(135.,195.,r))*smoothstep(.50,.96,coast);`)
      .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        float variance = min(.11,max(length(dFdx(skin)),length(dFdy(skin)))*.19);
        roughnessFactor = mix(.067+.049*gust+variance+.078*min(1.,footprint),.14+.075*smoothstep(.12,2.8,footprint),smoothstep(62.,154.,r))
          + .54*foam + swept*(.055+.095*fine);`)
      .replace('#include <normal_fragment_maps>',`normal = normalize(mat3(viewMatrix)*skin);`)
      .replace('#include <opaque_fragment>',`
        float fresnel = riverFresnel(facing,skin,roughnessFactor);
        vec4 bank = riverReflection(vFreshwaterWorld,skin,facing,roughnessFactor,footprint);
        vec3 reflectedRiver = riverSpecular(reflectedLight.indirectSpecular,bank,fresnel)*(1.-hullShade*.31);
        vec3 transmittedLight = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse)*(1.-fresnel*(1.-foam));
        vec3 crestLight = reflectedLight.directDiffuse*vec3(.16,.36,.29)*thin*backlit;
        outgoingLight = transmittedLight + crestLight + riverGlints(reflectedLight.directSpecular) +
          mix(reflectedRiver,reflectedLight.indirectSpecular,foam);
        if (whiteWater>0. && cover>.01) {
          float scattering = .5;
          #if NUM_DIR_LIGHTS > 0
            scattering = smoothstep(-.69,.82,dot(skin,sunlight));
          #endif
          float faces = smoothstep(-.03,.147,mix(wake.r+textureHeight,roll,whiteWater)+.14*(coarse-.52));
          float veil = smoothstep(.31,.74,bubblesAtSurface+.19*(jets-.52));
          vec3 cloud = mix(vec3(.079,.211,.241),vec3(1.,.998,.955),veil);
          float crestScatter = .25+.42*faces+.33*scattering+.31*backlit;
          vec3 scattered = sprayLight*cloud*crestScatter*(.53+1.26*beads);
          float cavity = 1.-.47*(1.-faces)*(1.-veil);
          outgoingLight = mix(outgoingLight,outgoingLight*cavity,whiteWater*cover);
          outgoingLight = mix(outgoingLight,scattered,whiteWater*foam*(.61+.19*fresh));
        }
        if (pontoonWake) outgoingLight *= 1.-hullShade*(.11+.29*foam);
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'boat-displaced-water';
  patchHullWater(material);
  const sheet = new THREE.Mesh(grid,material);
  sheet.name = 'boat-water-surface'; sheet.frustumCulled = false; sheet.receiveShadow = true;
  spindrift.layers.set(overlay);
  spindrift.visible = false;
  scene.add(spindrift);
  sheet.renderOrder = -4; sheet.layers.set(overlay); reflectScenery(sheet,'water'); sheet.visible = false; scene.add(sheet);
  const overhead = new THREE.OrthographicCamera(-motorReach,motorReach,motorReach,-motorReach,.1,100);
  overhead.up.set(0,0,-1);
  const savedColour = new THREE.Color();
  let revision = -1, lastLevel = Infinity, depthChart: ((x:number,z:number)=>number) | undefined;
  function pointCamera(x:number,z:number,surface:number,half:number) {
    overhead.left = -half; overhead.right = half; overhead.top = half; overhead.bottom = -half;
    overhead.position.set(x,surface+40,z); overhead.lookAt(x,surface,z); overhead.updateProjectionMatrix();
  }
  function visible(on:boolean) {
    sheet.visible = on;
    if (!on) spindrift.visible = false; trail.visible = contact.visible = eddies.visible = !on;
    if (!on) { boatWaterPatch.frame.value.w = -1; reflectPontoonWake(null); }
  }
  let enabled = false, spectrumStart = NaN, filteredScale = 1, lastTime = NaN;
  return {
    sheet, spindrift, reflectionDue: mirror.due,
    passes: [field.scene, ripples.quad, flow.quad, new THREE.Mesh(sheet.geometry, stencil)],
    targets: [mask, field.target, field.detail, ...ripples.targets, ...flow.targets, ...mirror.targets],
    prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, boat: Boat, strength:number,
      chart: ((x:number,z:number)=>number) | undefined, version:number, waters:()=>THREE.Mesh[], on:boolean, scale:number) {
      if (!on) { if (enabled) this.stop(); return; }
      if (!enabled) { mirror.reset(); void loadWaves().catch(()=>{}); }
      const elapsed = boat.clock-lastTime;
      filteredScale = enabled && elapsed>=0 ? THREE.MathUtils.damp(filteredScale,scale,scale<filteredScale ? 8 : 3,elapsed) : scale;
      riverUniforms.riverFilterScale.value = scale/filteredScale;
      lastTime = boat.clock;
      enabled = true;
      const x = boat.position.x, z = boat.position.z;
      const frame = boatWaterPatch.maskFrame.value, surface = boat.level;
      const target = renderer.getRenderTarget(), alpha = renderer.getClearAlpha();
      renderer.getClearColor(savedColour);
      try {
        renderer.setClearColor(0,0);
        if (version !== revision || Math.abs(lastLevel-surface)>.018 || Math.max(Math.abs(frame.x-x),Math.abs(frame.y-z))>12 || chart!==depthChart) {
          if (version !== revision) {
            maskScene.clear();
            for (const mesh of waters()) {
              if (!mesh.visible) continue;
              const proxy = new THREE.Mesh(mesh.geometry,stencil);
              proxy.matrixAutoUpdate = false; proxy.matrix.copy(mesh.matrixWorld); maskScene.add(proxy);
            }
          }
          frame.set(x,z); revision=version; lastLevel=surface; level.value=surface; depthChart=chart;
          if (chart) {
            for (let j=0;j<depthSize;j++) for (let i=0;i<depthSize;i++) {
              const depth = chart(x+((i+.5)/depthSize-.5)*2*maskReach,z-((j+.5)/depthSize-.5)*2*maskReach);
              heights[j*depthSize+i] = Math.round(255*Math.min(16,depth>0?depth:3)/16);
            }
          } else heights.fill(64);
          depths.needsUpdate = true;
          pointCamera(x,z,surface,maskReach); renderer.setRenderTarget(mask); renderer.render(maskScene,overhead);
        }
        uniforms.fieldReach.value = boat.spec.engine ? motorReach : 30;
        const centres = uniforms.fieldCentres.value;
        const wideStep = 2*uniforms.fieldReach.value/field.target.width, fineStep = 2*detailReach/field.detail.width;
        centres.set(Math.round(x/wideStep)*wideStep,Math.round(z/wideStep)*wideStep,Math.round(x/fineStep)*fineStep,Math.round(z/fineStep)*fineStep);
        const active = boat.spec.id==='runabout';
        uniforms.pontoonWake.value = pontoon.active && !!wake.propeller;
        if (active) displacement.advance(renderer,boat,wake.release,wake.propeller);
        const spray = impacts.material.uniforms;
        spray.hasWake.value=active;
        spray.displacement.value=displacement.uniforms.displacement.value;
        spray.shortWaves.value=displacement.uniforms.shortWaves.value;
        spray.displacementCentre.value.copy(displacement.uniforms.displacementCentre.value);
        contact.updateWorldMatrix(true,false);
        pointCamera(centres.x,centres.y,surface,uniforms.fieldReach.value);
        field.render(renderer,overhead,field.target);
        if (active) displacement.addTo(renderer,field.target,centres.x,centres.y,uniforms.fieldReach.value);
        pointCamera(centres.z,centres.w,surface,detailReach);
        field.render(renderer,overhead,field.detail);
        if (active) displacement.addTo(renderer,field.detail,centres.z,centres.w,detailReach);
        ripples.advance(renderer,centres.z,centres.w,boat.clock);
        const jet = wake.propeller;
        uniforms.washPower.value = jet && boat.throttle>0 && boat.surge>0 ? boat.churn : 0;
        if (jet) uniforms.washFrame.value.set(jet.hub.x,jet.hub.z,jet.axis.x,jet.axis.z);
        flow.advance(renderer,boat);
      } finally {
        renderer.setRenderTarget(target); renderer.setClearColor(savedColour,alpha);
      }
      sheet.visible = spindrift.visible = false;
      trail.visible = contact.visible = eddies.visible = false;
      boatWaterPatch.frame.value.w = -1;
      uniforms.riverHull.value.set(boat.position.x,boat.position.z,Math.cos(boat.heading),Math.sin(boat.heading));
      const fine = uniforms.fieldCentres.value;
      reflectPontoonWake(boat.spec.id==='pontoon' ? field.detail.texture : null,fine.z,fine.w,detailReach,boat.clock,wake.bubbles,uniforms.sprayLight.value);
      mirror.update(renderer,scene,camera,surface,boat.clock);
      riverUniforms.riverTime.value = boat.clock; riverUniforms.riverWind.value = strength;
      const offset = uniforms.pontoonWake.value ? sternFocus : 0;
      const hull = uniforms.riverHull.value;
      sheet.position.set(gridCentre(x-offset*hull.z),surface,gridCentre(z-offset*hull.w));
      grid.focusStern(uniforms.pontoonWake.value);
      boatWaterPatch.frame.value.set(x,z,surface,135);
      boatWaterPatch.mask.value = mask.texture;
      uniforms.diveTime.value = boat.clock; uniforms.waveStrength.value = strength;
      if (waveUniforms.rippleFrames.value && (!Number.isFinite(spectrumStart) || boat.clock < spectrumStart)) spectrumStart = boat.clock;
      uniforms.spectrumReady.value = Number.isFinite(spectrumStart) ? THREE.MathUtils.smoothstep(boat.clock-spectrumStart,0,.45) : 0;
      visible(true);
      const shedding = boat.spec.id==='pontoon' && boat.surge>2.6 && pontoon.loads.lengthSq()>0;
      spindrift.visible = (boat.spec.id==='runabout' || shedding) && trail.geometry.drawRange.count>0;
      const small = camera.aspect<1 || renderer.domElement.height<600;
      spindrift.geometry.setDrawRange(0,(shedding ? 8192 : 65536)*(small ? .5 : 1));
    },
    stop() { enabled=false; impacts.material.uniforms.hasWake.value=false; visible(false); flow.reset(); displacement.reset(); ripples.reset(); mirror.reset(); spectrumStart=NaN; revision=-1; },
    dispose() {
      visible(false); boatWaterPatch.mask.value = null;
      mask.dispose(); flow.dispose(); displacement.dispose(); ripples.dispose(); field.dispose(); mirror.dispose(); stencil.dispose(); depths.dispose();
      spindrift.removeFromParent(); spindrift.geometry.dispose(); spindrift.material.dispose();
      sheet.removeFromParent(); sheet.geometry.dispose(); material.dispose();
    },
  };
}
