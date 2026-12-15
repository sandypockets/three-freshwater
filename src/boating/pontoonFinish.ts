import * as THREE from 'three';
import { pontoonOptics, stableWaterShadows } from '../reflections/boatReflection';
import { mirrorStreet } from '../water/surfaces';
import type { BoatMeta } from './boatAsset';

const { tubeField,tubeFrame } = pontoonOptics;
const tubeDrops = { value:null as THREE.Texture | null };
const tubeLight = { value: new THREE.Color() };

export function reflectPontoonWake(map:THREE.Texture | null, x=0, z=0, reach=1, clock=0, bubbles:THREE.Texture | null=null, light?:THREE.Color) {
  tubeField.value = map;
  tubeDrops.value = map ? bubbles : null;
  if (light) tubeLight.value.copy(light);
  tubeFrame.value.set(x,z,map ? .5/reach : 0,clock);
}

function finishOutboard(material:THREE.MeshPhysicalMaterial) {
  material.color.set('#222c35');
  material.clearcoatRoughness = .11;
  material.roughness = .255;
  material.metalness = .41;
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 96;
  const g = canvas.getContext('2d')!;
  const foil = g.createLinearGradient(0,0,0,canvas.height);
  foil.addColorStop(0,'#f5f4ee'); foil.addColorStop(.51,'#c4ccd0');
  foil.addColorStop(.57,'#919ca7'); foil.addColorStop(1,'#ced5d6');
  g.fillStyle = foil;
  g.font = 'italic 900 82px Arial';
  g.textAlign = 'center';
  g.fillText('115',125,76);
  const stamp = new THREE.CanvasTexture(canvas);
  stamp.colorSpace = THREE.SRGBColorSpace;
  stamp.anisotropy = 4;
  material.addEventListener('dispose',()=>stamp.dispose());
  const dress = material.onBeforeCompile;
  material.customProgramCacheKey = () => 'pontoon-outboard';
  material.onBeforeCompile = function(shader,renderer) {
    dress.call(this,shader,renderer);
    shader.uniforms.stamp = {value:stamp};
    shader.vertexShader = shader.vertexShader.replace('#include <common>',`#include <common>
      varying vec3 localMotor;`).replace('#include <begin_vertex>',`#include <begin_vertex>
        localMotor = position;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 localMotor;
      uniform sampler2D stamp;`).replace('#include <color_fragment>',`#include <color_fragment>
        float side = smoothstep(.145,.24,abs(localMotor.z));
        float sweep = localMotor.y-.471-.18*(localMotor.x+.37);
        float aa = max(.0008,fwidth(sweep));
        float strip = smoothstep(-.025-aa,-.025+aa,sweep)*(1.-smoothstep(.009-aa,.009+aa,sweep));
        float pin = 1.-smoothstep(.003,.003+aa,abs(sweep-.015));
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.058,.101,.162),strip*side);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.28,.31,.345),pin*side);
        vec2 label = vec2(.5+localMotor.z/.45,(localMotor.y-.495)/.174);
        float rear = (1.-smoothstep(-.58,-.54,localMotor.x))*(1.-smoothstep(.163,.212,abs(localMotor.z)));
        vec4 numerals = texture2D(stamp,clamp(label,0.,1.));
        diffuseColor.rgb = mix(diffuseColor.rgb,numerals.rgb,numerals.a*rear);`);
  };
}

export function finishPontoon(material:THREE.MeshPhysicalMaterial, tubes?:BoatMeta['tubes']) {
  if (material.name==='canvas') {
    material.side = THREE.FrontSide;
    material.shadowSide = THREE.DoubleSide;
    return;
  }
  if (material.name==='motor_cowl') return finishOutboard(material);
  const leg = material.name==='motor_dark';
  if (!leg && material.name!=='aluminium') return;
  if (leg) {
    mirrorStreet(material);
    material.clearcoat = .58;
    material.clearcoatRoughness = .185;
    material.roughness = .26;
    material.color.set('#27303a');
  }
  const outer = tubes?.[0], profile = outer?.profile[0];
  const capSection = new THREE.Vector3(Math.abs(outer?.y ?? 0),profile ? (profile[1]+profile[2])*.5 : 0,outer?.stern ?? -10);
  const dress = material.onBeforeCompile;
  material.customProgramCacheKey = () => 'pontoon-wet-'+material.name;
  material.onBeforeCompile = function(shader,renderer) {
    dress.call(this,shader,renderer);
    Object.assign(shader.uniforms,{tubeField,tubeFrame,tubeDrops,tubeLight,capSection:{value:capSection}});
    shader.vertexShader = shader.vertexShader.replace('#include <common>',`#include <common>
      uniform vec3 capSection;
      varying vec4 tubeGrain;
      varying vec3 tubePoint;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        tubePoint = position;
        float centre = capSection.x*step(capSection.x*.5,abs(position.z))*sign(position.z);
        vec3 brush = vec3(0.,centre-position.z,position.y-capSection.y);
        float cap = step(position.x,capSection.z+.006)*smoothstep(.78,.95,-normal.x);
        tubeGrain = vec4(mat3(modelViewMatrix)*brush,cap);`);
    shader.fragmentShader = stableWaterShadows(shader.fragmentShader).replace('#include <common>',`#include <common>
      varying vec3 tubePoint;
      varying vec4 tubeGrain;
      uniform sampler2D tubeField, tubeDrops;
      uniform vec3 tubeLight;
      const bool motorLeg = ${leg};
      uniform vec4 tubeFrame;`)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        float air = 0., runoff = 0., gleam = 0., lather = 0.;
        vec4 waterBounce = vec4(0.);
        float height = hullPoint.y-boatLevel;
        if (tubeFrame.z>0. && height<.48) {
          vec3 outward = inverseTransformDirection(normal,viewMatrix);
          vec2 uv = (hullPoint.xz-tubeFrame.xy)*vec2(1.,-1.)*tubeFrame.z+.5;
          vec2 reach = outward.xz*vec2(1.,-1.)*tubeFrame.z;
          vec4 shore = textureLod(tubeField,uv+(motorLeg?.026:.085)*reach,0.);
          vec4 reflected = textureLod(tubeField,uv+(.22+.81*max(0.,height))*reach,0.);
          float along = dot(hullPoint.xz,vec2(7.93,6.48));
          float phase = tubeFrame.w;
          float shifting = sin(along+phase*2.57)+.53*sin(2.66*along-phase*3.7);
          float gap = height-shore.r-shifting*.012;
          float glaze = 1.-smoothstep(.015,.24,gap);
          float scatter = smoothstep(.06,1.48,.61*shore.g+.47*reflected.g);
          float shimmer = .5+.5*sin(along*3.74+height*74.+shifting*1.92+reflected.r*29.);
          air = scatter*glaze*(.63+.37*shimmer);
          float ripple = glaze*(.006+.028*scatter);
          float stern = motorLeg ? 1. : 1.-smoothstep(-3.27,-2.68,tubePoint.x);
          if (stern>0.) {
            vec2 metal = vec2(tubePoint.z+tubePoint.x*.73,tubePoint.y);
            vec3 streaks = textureLod(tubeDrops,metal*vec2(2.43,.34),0.).rgb;
            vec3 drops = textureLod(tubeDrops,metal*vec2(5.7,4.91)+vec2(.1,phase*.16),.45).rgb;
            float spray = smoothstep(.01,.44,shore.b+.74*reflected.g);
            vec3 rivulets = textureLod(tubeDrops,metal*vec2(4.1,.58)+vec2(.047*streaks.y,phase*.116),.72).rgb;
            float trails = smoothstep(.49,.86,rivulets.y+.34*(streaks.y-.46));
            float drips = .042*streaks.g+.022*drops.g+.090*spray+.068*trails;
            float film = 1.-smoothstep(.012,.176,gap-drips+.028);
            float beads = (1.-smoothstep(.038,.14,drops.b))*smoothstep(.24,.83,drops.g);
            float wave = .28*reflected.g+.49*drops.g+streaks.g*.36+.21*streaks.b;
            float rippled = smoothstep(.46,.99,streaks.g+.26*(drops.g-.48));
            float satin = .375+.048*(streaks.g-.5)+.022*(drops.g-.47);
            float finish = motorLeg ? .22 : satin-.116*film;
            roughnessFactor = mix(roughnessFactor,finish,stern);
            float top = 1.-smoothstep(.29,.43,height);
            runoff = film*stern*top;
            vec3 ray = reflect(normalize(hullPoint-cameraPosition),outward);
            vec2 ripples = textureLod(tubeDrops,metal*vec2(.74,2.86)+vec2(.04,phase*.136)+.052*streaks.gb,.94).gb-vec2(.5,.38);
            float pitch = -ray.y+.052*(streaks.g-.5)+.092*(rivulets.g-.5)+.18*beads+.23*ripples.x;
            float distanceToWater = clamp((gap+.036)/max(.19,pitch),.068,1.24);
            vec2 projection = ray.xz*distanceToWater+.12*ripples;
            vec4 returnFlow = textureLod(tubeField,uv+projection*vec2(1.,-1.)*tubeFrame.z,0.);
            float flash = smoothstep(.11,1.63,returnFlow.g+.64*returnFlow.b+.48*drops.g-.23+.42*ripples.x);
            float reflectedLightLevel = smoothstep(-.12,.27,pitch+.83*returnFlow.r);
            vec3 pool = mix(vec3(.039,.078,.083),vec3(.54,.66,.70),flash*(.43+.49*streaks.g));
            pool += vec3(.21,.27,.31)*(.14+.86*spray)*smoothstep(.18,.47,ripples.x+.26*ripples.y+.13*trails);
            waterBounce = vec4(tubeLight*pool,stern*top*reflectedLightLevel*(.16+.57*film));
            waterBounce.a *= motorLeg ? .094 : .46+.26*tubeGrain.w;
            air *= 1.-.69*stern;
            float glint = smoothstep(.12,.37,ripples.x+.25*ripples.y)*smoothstep(.38,.74,drops.g);
            gleam = runoff*(.09+.91*spray)*(.47*wave+.28*rippled+4.7*beads+.14*trails+1.2*glint);
            float froth = smoothstep(.28,1.3,shore.g+.28*reflected.g)*smoothstep(.16,.84,shore.a);
            float tongue = .024*wave+.033*rippled+.042*beads+.015*shimmer;
            float fringe = 1.-smoothstep(-.018,.043,gap-tongue);
            lather = froth*fringe*stern*(.21+.63*drops.g+.16*streaks.b);
            if (motorLeg) lather *= .16+.84*smoothstep(.39,.70,drops.g+.28*ripples.x);
            ripple *= 1.-.72*stern;
            ripple += runoff*(.049*(streaks.g-.37)+.14*beads+.066*trails);
            diffuseColor.rgb *= 1.-stern*(.18+.16*film+.043*(.49-streaks.g));
          }
          vec3 tangent = vec3(-outward.z,0.,outward.x);
          vec3 disturb = tangent*shifting+vec3(0.,shimmer-.5,0.);
          normal = normalize(normal+mat3(viewMatrix)*disturb*ripple);
          roughnessFactor += (.09*glaze+.16*air)*(1.-stern);
          diffuseColor.rgb += glaze*vec3(.016,.057,.043)*(1.-stern);
        }`)
      .replace('#include <opaque_fragment>',`
        #if NUM_DIR_LIGHTS > 0
          if (!motorLeg && tubeGrain.w>0.) {
            float radius = length(tubeGrain.xyz);
            vec3 tangent = tubeGrain.xyz/max(.004,radius);
            vec3 halfDir = normalize(directionalLights[0].direction+normalize(vViewPosition));
            float highlight = dot(halfDir,tangent);
            float grain = exp(-9.6*highlight*highlight)-.42;
            float rings = sin(584.*radius)*.033*(1.-smoothstep(.002,.008,fwidth(radius)));
            float weld = 1.-smoothstep(.278,.317,radius);
            float spun = tubeGrain.w*smoothstep(.005,.064,radius)*weld;
            outgoingLight *= 1.+spun*(.52*grain+rings);
          }
        #endif
        vec3 glimmer = reflectedLight.indirectDiffuse+reflectedLight.directDiffuse;
        outgoingLight += air*(.76*glimmer+outgoingLight*.42);
        float reflection = motorLeg ? .038 : .14;
        outgoingLight = mix(outgoingLight,waterBounce.rgb,waterBounce.a);
        outgoingLight *= 1.-runoff*(motorLeg?.17:.29);
        outgoingLight += tubeLight*gleam*reflection*vec3(.8,.94,1.);
        outgoingLight = mix(outgoingLight,tubeLight*vec3(.72,.84,.91),lather*(motorLeg?.66:.48));
        #include <opaque_fragment>`);
  };
}
