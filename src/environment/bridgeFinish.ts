import * as THREE from 'three';
import { bridgePaint, type Coating } from './bridgePaint';
import { bridgeMineral } from './bridgeMineral';
import { dryCrossing, type BridgeWater } from './bridgeWater';
import type { Slot } from '../shared/types';

const coatings: Record<string, Coating> = {
  alexandra: 'heritage',
  chaudiere: 'heritage',
  commanda: 'heritage',
  laurier: 'heritage',
  pretoria: 'heritage',
  flora: 'recent',
  pidaban: 'recent',
  corktown: 'recent',
};

type Finish = 'bridgeAluminium' | 'bridgeStainless' | 'bridgeCopper' | 'bridgeTimber';
const finishes = new WeakMap<THREE.Material, Map<Finish, THREE.Material>>();

function surface(base: THREE.Material, finish: Finish) {
  if (!(base instanceof THREE.MeshStandardMaterial)) return base;
  let byFinish = finishes.get(base);
  if (!byFinish) finishes.set(base, (byFinish = new Map()));
  const cached = byFinish.get(finish);
  if (cached) return cached;
  const material = base.clone();
  const brushed = finish === 'bridgeAluminium' || finish === 'bridgeStainless';
  material.roughness = finish === 'bridgeAluminium' ? 0.49 : finish === 'bridgeStainless' ? 0.34 : 0.78;
  material.metalness = brushed ? 0.74 : finish === 'bridgeCopper' ? 0.24 : 0;
  material.map = material.normalMap = material.roughnessMap = null;
  material.customProgramCacheKey = () => base.customProgramCacheKey() + '/' + finish;
  material.onBeforeCompile = (shader, renderer) => {
    base.onBeforeCompile.call(material, shader, renderer);
    shader.vertexShader =
      'varying vec2 finishUV; varying vec3 finishWorld;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        'finishUV=uv;finishWorld=(modelMatrix*vec4(transformed,1.)).xyz;\n#include <project_vertex>',
      );
    shader.fragmentShader =
      `
      varying vec2 finishUV; varying vec3 finishWorld;
      float finishHash(vec2 p){ vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z); }
      float finishNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(finishHash(i),finishHash(i+vec2(1.,0.)),f.x),mix(finishHash(i+vec2(0.,1.)),finishHash(i+1.),f.x),f.y);}
    ` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n' +
          (finish === 'bridgeTimber'
            ? `
        float course=finishUV.x/.16, board=floor(course), seam=min(fract(course),1.-fract(course))*.16;
        float grain=finishNoise(vec2(finishUV.y*2.8,finishUV.x*88.+board*.7));
        float split=(1.-smoothstep(.001,.003+fwidth(finishUV.x),seam))*(1.-smoothstep(.016,.09,fwidth(finishUV.x)));
        diffuseColor.rgb*=mix(.78,1.12,finishHash(vec2(board,2.)))*(.87+.24*grain)*(1.-.52*split);
      `
            : brushed
              ? `
        float brush=finishNoise(finishUV*vec2(3.,180.));
        diffuseColor.rgb*=.95+.09*mix(brush,.5,smoothstep(.002,.018,fwidth(finishUV.y)));
      `
              : `
        float exposure=finishNoise(finishWorld.xz*2.+finishWorld.y*.21);
        diffuseColor.rgb*=mix(vec3(.72,.78,.69),vec3(1.09,1.16,1.06),exposure);
      `),
      );
  };
  byFinish.set(finish, material);
  return material;
}

export function bridgeFinish(base: THREE.Material, slot: Slot, id = '', water: BridgeWater = dryCrossing) {
  if (slot === 'frame' || slot === 'rivetedSteel' || slot === 'bridgeSteel')
    return bridgePaint(base, slot === 'rivetedSteel', coatings[id] ?? 'painted');
  if (slot === 'bridgeWetConcrete') return bridgeMineral(base, 'wetConcrete', water);
  if (slot === 'bridgeWetMasonry') return bridgeMineral(base, 'wetMasonry', water);
  if (slot === 'bridgeMasonry') return bridgeMineral(base, 'masonry', water);
  if (slot === 'bridgeAshlar') return bridgeMineral(base, 'rock', water);
  if (slot === 'limestone') return bridgeMineral(base, 'limestone', water);
  if (slot === 'concrete' || slot === 'bridgeConcrete')
    return bridgeMineral(base, id === 'alexandra' ? 'rock' : 'concrete', water);
  if (slot === 'bridgeAluminium' || slot === 'bridgeTimber' || slot === 'bridgeCopper' || slot === 'bridgeStainless')
    return surface(base, slot);
  return base;
}
