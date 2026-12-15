import * as THREE from 'three';
import { loadPhotoSurface } from './photoTextures';
import type { Surface } from './textures';
import type { BridgeWater } from './bridgeWater';

export const PIER_WASH_SPAN = 32;
export const pierWash = {
  pierWaterLevel: { value: 0 },
  pierWashMap: { value: null as THREE.Texture | null },
  pierPatch: { value: new THREE.Vector4() },
};
type Stone = 'rock' | 'limestone' | 'concrete' | 'sandstone';
export type Mineral = Stone | 'wetConcrete' | 'wetMasonry' | 'masonry';
const materials = new WeakMap<THREE.Material, WeakMap<BridgeWater, Map<Mineral, THREE.Material>>>();
const surfaces = new Map<Stone, Promise<Surface | undefined>>();

export function bridgeSurfacesReady() {
  return Promise.allSettled(surfaces.values());
}

export function loadBridgeSurface(texture: Stone) {
  const cached = surfaces.get(texture);
  if (cached) return cached;
  const maps = loadPhotoSurface(texture, texture === 'rock' ? '#c5c0b2' : '#ddd9cf', 4).catch(() => {
    surfaces.delete(texture);
    return undefined;
  });
  surfaces.set(texture, maps);
  return maps;
}

export function bridgeMineral(base: THREE.Material, finish: Mineral, water: BridgeWater) {
  if (!(base instanceof THREE.MeshStandardMaterial)) return base;
  let byWater = materials.get(base);
  if (!byWater) materials.set(base, (byWater = new WeakMap()));
  let finishes = byWater.get(water);
  if (!finishes) byWater.set(water, (finishes = new Map()));
  const cached = finishes.get(finish);
  if (cached) return cached;
  const stone = base.clone();
  stone.metalness = 0;
  stone.roughness = 0.94;
  const masonry = finish === 'wetMasonry' || finish === 'masonry';
  const texture = masonry ? 'limestone' : finish === 'wetConcrete' ? 'concrete' : finish;
  stone.normalScale.setScalar(texture === 'concrete' ? 0.42 : 0.62);
  void loadBridgeSurface(texture).then(surface => {
    if (!surface) return;
    Object.assign(stone, { map: surface.map, normalMap: surface.normalMap, roughnessMap: surface.roughnessMap });
    stone.needsUpdate = true;
  });
  stone.customProgramCacheKey = () =>
    base.customProgramCacheKey() + '/bridge-mineral/' + finish + '/' + water.channels.length;
  stone.onBeforeCompile = (shader, renderer) => {
    base.onBeforeCompile.call(stone, shader, renderer);
    Object.assign(shader.uniforms, pierWash, {
      bridgeAxis: { value: water.axis },
      bridgeChannels: { value: water.channels },
    });
    shader.vertexShader =
      'varying vec3 ashlarPosition; varying float heightAboveWater;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        'heightAboveWater=uv.y;ashlarPosition=(modelMatrix*vec4(transformed,1.)).xyz;\n#include <project_vertex>',
      );
    if (masonry || texture === 'concrete') {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <uv_vertex>',
        `
        #include <uv_vertex>
        vec3 stoneWorld=(modelMatrix*vec4(position,1.)).xyz;
        vec3 faceNormal=normalize(mat3(modelMatrix)*normal);
        vec2 across=vec2(faceNormal.z,-faceNormal.x);
        vec2 metricUV=abs(faceNormal.y)>.85 ? stoneWorld.xz : vec2(dot(stoneWorld.xz,across/max(.001,length(across))),stoneWorld.y);
        #ifdef USE_MAP
          vMapUv=(mapTransform*vec3(metricUV,1.)).xy;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv=(normalMapTransform*vec3(metricUV,1.)).xy;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv=(roughnessMapTransform*vec3(metricUV,1.)).xy;
        #endif
      `,
      );
    }
    shader.fragmentShader =
      `
      varying vec3 ashlarPosition; varying float heightAboveWater;
      uniform sampler2D pierWashMap;
      uniform vec4 pierPatch,bridgeAxis;
      uniform float pierWaterLevel;
      ${water.channels.length ? `uniform vec4 bridgeChannels[${water.channels.length}];` : ''}
      float mappedWater(vec2 p){
        float level=-10000.;
        ${
          water.channels.length
            ? `
        float along=dot(p-bridgeAxis.xy,bridgeAxis.zw);
        for(int i=0;i<${water.channels.length};i++){
          vec4 run=bridgeChannels[i];
          if(along>=run.x && along<=run.y) level=mix(run.z,run.w,clamp((along-run.x)/max(.01,run.y-run.x),0.,1.));
        }`
            : ''
        }
        return level;
      }
      float stoneHash(vec2 id){vec3 q=fract(id.xyx*vec3(.113,.127,.139));q+=dot(q,q.yzx+21.41);return fract((q.x+q.z)*q.y);}
      float stonePore(vec2 p){
        vec2 i=floor(p), f=fract(p);f=f*f*(3.-2.*f);
        return mix(mix(stoneHash(i),stoneHash(i+vec2(1.,0.)),f.x),mix(stoneHash(i+vec2(0.,1.)),stoneHash(i+1.),f.x),f.y);
      }
    ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      #include <map_fragment>
      #ifdef USE_MAP
        float luminance=dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
        diffuseColor.rgb=mix(vec3(.52),mix(vec3(luminance),diffuseColor.rgb,.32),.75);
      #endif
    `,
        )
        .replace(
          '#include <color_fragment>',
          `
      #include <color_fragment>
      vec2 at=(ashlarPosition.xz-pierPatch.xy)*pierPatch.z+.5;
      bool localWash=pierPatch.w>.5 && all(greaterThan(at,vec2(0.))) && all(lessThan(at,vec2(1.)));
      float level=${finish === 'wetConcrete' || finish === 'wetMasonry' ? 'ashlarPosition.y-heightAboveWater' : 'mappedWater(ashlarPosition.xz)'};
      if(localWash) level=pierWaterLevel;
      float above=ashlarPosition.y-level;
      ${
        texture === 'concrete'
          ? `
      vec2 form=vec2(dot(ashlarPosition.xz,vec2(.81,.59)),ashlarPosition.y);
      float aggregate=stonePore(form*5.4);
      float jointDist=abs(fract((form.y+.37)/1.24)-.5)*1.24;
      float joint=(1.-smoothstep(.003,.012+fwidth(form.y),jointDist))*(1.-smoothstep(.018,.09,fwidth(form.y)));
      diffuseColor.rgb*=(.955+.075*aggregate)*(1.-joint*.16);
      `
          : ''
      }
      float damp=0.,glaze=0.;
      if(above<1.0){
        vec2 along=vec2(dot(ashlarPosition.xz,vec2(.846,.717)),ashlarPosition.y);
        float pores=stonePore(along*7.7)*.62+.38*stonePore(along*29.);
        float mineral=stonePore(along*vec2(1.6,1.15));
        vec2 wetHeights=vec2(0.,.082);
        if(localWash){
          vec2 edge=smoothstep(vec2(0.),vec2(.06),min(at,1.-at));
          wetHeights=mix(wetHeights,texture2D(pierWashMap,at).rg,edge.x*edge.y);
        }
        float edgeNoise=.029*(pores-.5);
        float capillary=.07+.12*mineral+.052*pores;
        float stainTop=.24+.25*mineral+.09*pores;
        float stain=(1.-smoothstep(stainTop-.10,stainTop+.09,above))*(.19+.15*pores);
        damp=1.-smoothstep(wetHeights.y+edgeNoise-.018,wetHeights.y+capillary+edgeNoise,above);
        glaze=1.-smoothstep(wetHeights.x+edgeNoise+.012,wetHeights.x+.043+.034*pores,above);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.62,.67,.59),stain);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.43,.47,.45),damp);
        diffuseColor.rgb*=1.-.17*glaze;
      }
    `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
      #include <roughnessmap_fragment>
      roughnessFactor=mix(max(.69,roughnessFactor),.55,damp);
      roughnessFactor=mix(roughnessFactor,.27,glaze);
    `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      #include <normal_fragment_maps>
      normal=normalize(mix(normal,nonPerturbedNormal,.31*glaze));
    `,
        );
  };
  finishes.set(finish, stone);
  return stone;
}
