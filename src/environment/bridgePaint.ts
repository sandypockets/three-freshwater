import * as THREE from 'three';

export type Coating = 'heritage' | 'painted' | 'recent';
const finishes = new WeakMap<THREE.Material, Map<string, THREE.Material>>();

const pattern = `
  varying vec3 paintPosition;
  varying vec2 steelUV;
  float paintGrain(vec2 c){
    vec3 q=fract(c.xyx*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);
  }
  float paintNoise(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(paintGrain(i),paintGrain(i+vec2(1,0)),f.x),
               mix(paintGrain(i+vec2(0,1)),paintGrain(i+1.),f.x),f.y);
  }
`;

const rivetWear = `
  float r=length(steelUV);
  float available=1.-smoothstep(.45,2.2,length(fwidth(steelUV)));
  float contact=1.-smoothstep(.04,.34,abs(r-.98));
  float fissure=abs(r-(1.04+.48*patches+.18*grit));
  float undercut=1.-smoothstep(.03,.26,fissure);
  float radial=(r-1.22)/.64;
  float halo=exp(-radial*radial);
  float below=-steelUV.y-.72;
  float traceWidth=.19+.26*patches+.20*max(0.,1.-below/5.);
  float runoff=(steelUV.x+.23*(patches-.5)+.18*sin(below*1.34+patches*6.))/traceWidth;
  float wick=exp(-runoff*runoff);
  float tear=wick*smoothstep(-.22,.28,below)*(1.-smoothstep(1.5,5.2,below));
  float exposure=smoothstep(.28,.78,.44*streak+.56*patches);
  failing+=available*(.38+.62*exposure)*(.38*halo+.45*undercut+.34*contact+.42*tear);
  stain=max(stain, available*(.62*tear+.36*halo)*(.4+.6*exposure));
  cavity=available*contact*.30;
  burnish=available*(1.-smoothstep(.18,.85,r))*(1.-flakes);
`;

export function bridgePaint(base: THREE.Material, riveted = false, coating: Coating = 'heritage') {
  if (!(base instanceof THREE.MeshStandardMaterial)) return base;
  let cache = finishes.get(base);
  if (!cache) finishes.set(base, (cache = new Map()));
  const key = coating + '/' + Number(riveted);
  const cached = cache.get(key);
  if (cached) return cached;
  const paint = base.clone();
  paint.metalness = 0.16;
  paint.roughness = 0.65;
  paint.customProgramCacheKey = () => base.customProgramCacheKey() + '/bridge-enamel/' + key;
  paint.onBeforeCompile = (shader, renderer) => {
    base.onBeforeCompile.call(paint, shader, renderer);
    shader.vertexShader =
      'varying vec3 paintPosition; varying vec2 steelUV;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        'paintPosition=(modelMatrix*vec4(transformed,1.)).xyz;steelUV=uv;\n#include <project_vertex>',
      );
    shader.fragmentShader =
      pattern +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
      #include <color_fragment>
      vec2 metalUV=vec2(dot(paintPosition.xz,vec2(.713,.812)),dot(paintPosition,vec3(.48,.89,-.44)));
      float coarse=paintNoise(metalUV*.94)+.48*paintNoise(metalUV*2.26);
      float streak=paintNoise(vec2(metalUV.x*5.1,paintPosition.y*.66)+.45*coarse);
      float patches=paintNoise(metalUV*8.85+coarse);
      float footprint=length(fwidth(metalUV));
      float grit=mix(paintNoise(metalUV*81.),.50,smoothstep(.003,.027,footprint));
      float flakes=mix(.62*paintNoise(metalUV*28.7+patches)+.38*grit,.5,smoothstep(.018,.09,footprint));
      float sheltered=1.-smoothstep(12.,23.,paintPosition.y);
      float failing=.30*coarse+.22*streak+.20*patches+.13*flakes+.09*sheltered;
      float stain=.18*smoothstep(.57,.83,streak)*sheltered,cavity=0.,burnish=0.;
      ${
        riveted
          ? rivetWear
          : `
        float edgeDistance=min(abs(steelUV.x),abs(steelUV.y));
        float lip=1.-smoothstep(.005,.025+footprint,edgeDistance);
        failing+=lip*(.13+.14*flakes)*(1.-smoothstep(.025,.11,footprint));
      `
      }
      failing-=${coating === 'heritage' ? '0.' : coating === 'painted' ? '.135' : '.265'};
      stain*=${coating === 'heritage' ? '1.' : coating === 'painted' ? '.57' : '.20'};
      float chip=smoothstep(.69,.80,failing);
      float oxide=smoothstep(.77,.92,failing+.09*(flakes-.5));
      float brightIron=chip*(1.-oxide)*smoothstep(.53,.78,grit);
      vec3 intact=diffuseColor.rgb*(.83+.16*coarse+.10*flakes);
      vec3 oxidized=mix(vec3(.064,.032,.018),vec3(.272,.104,.033),.58*patches+.42*flakes);
      diffuseColor.rgb=mix(intact,vec3(.145,.065,.033),stain*.66);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.126,.093,.066),chip*.90);
      diffuseColor.rgb=mix(diffuseColor.rgb,oxidized,oxide);
      diffuseColor.rgb*=1.-cavity;
    `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      #include <normal_fragment_maps>
      float relief=(.00055*grit+.0026*flakes*oxide-.0017*chip)*(1.-smoothstep(.012,.066,footprint));
      vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
      vec3 acrossX=cross(dy,normal),acrossY=cross(normal,dx);
      float det=dot(dx,acrossX);
      normal=normalize(normal-(acrossX*dFdx(relief)+acrossY*dFdy(relief))*sign(det)/max(abs(det),1e-8));
    `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `
      #include <metalnessmap_fragment>
      roughnessFactor=mix(.61+.10*patches,.91,oxide);
      roughnessFactor=mix(roughnessFactor,.42,.72*brightIron+.25*burnish);
      metalnessFactor=mix(.14,.67,brightIron)*(1.-.80*oxide);
    `,
        );
  };
  cache.set(key, paint);
  return paint;
}
