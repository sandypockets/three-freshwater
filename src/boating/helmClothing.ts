import * as THREE from 'three';
import type { Boater } from './boater';
import { mirrorStreet } from '../water/surfaces';

const skin = /* glsl */`
  vec3 p = tailorPoint / (1.80/1.684);
  float cheek = smoothstep(.006,.062,abs(p.x));
  float hairline = 1.488 + .049*cheek + .039*(1.-smoothstep(.02,.105,p.z));
  float jaw = smoothstep(1.440,1.470,p.y)*(1.-smoothstep(hairline-.008,hairline+.008,p.y));
  jaw *= smoothstep(-.008,.060,p.z);
  float moustache = (1.-smoothstep(.021,.034,abs(p.x)))*(1.-smoothstep(.004,.011,abs(p.y-1.519)))*smoothstep(.127,.141,p.z);
  float lip = (1.-smoothstep(.017,.032,abs(p.x)))*(1.-smoothstep(.005,.011,abs(p.y-1.5035)))*smoothstep(.125,.138,p.z);
  vec3 cell = fract(floor(p*890.)*vec3(.1031,.1030,.0973));
  cell += dot(cell,cell.yxz+33.33);
  float follicle = fract((cell.x+cell.y)*cell.z);
  float resolve = 1.-smoothstep(.00065,.0023,length(fwidth(p)));
  float whisker = max(jaw,moustache*.75)*(1.-lip)*mix(.37,.19+.44*follicle,resolve);
  diffuseColor.rgb *= mix(vec3(1.),vec3(.31,.39,.45),whisker);
  diffuseColor.rgb *= mix(vec3(1.),vec3(1.09,.91,.87),exp(-pow(abs(p.y-1.545)/.020,2.))*cheek*smoothstep(.08,.12,p.z));
`;

const cap = /* glsl */`
  vec3 p = tailorPoint / (1.80/1.684);
  float crown = smoothstep(1.604,1.622,p.y);
  float angle = atan(p.x,p.z-.049);
  float seam = abs(sin(angle*3.+1.571));
  float seamWidth = max(.02,fwidth(seam));
  float doubleNeedle = 1.-smoothstep(.018,.018+seamWidth,abs(seam-.074));
  diffuseColor.rgb *= 1.-.30*crown*(1.-smoothstep(.010,.030+seamWidth,seam));
  diffuseColor.rgb += vec3(.035,.044,.045)*doubleNeedle*crown;
  float y = p.y-1.649, edge = fwidth(y)+.0006;
  float thread = min(abs(y+.38*abs(p.x)),abs(y+.008+.38*abs(p.x)));
  float burgee = (1.-smoothstep(.0014,.0014+edge,thread))*(1.-smoothstep(.017,.020,abs(p.x)))*smoothstep(.114,.134,p.z);
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.55,.47,.32),burgee*.90);
`;

export function dressHelmsman(figure: Boater) {
  const head = figure.group.getObjectByName('boater head') as THREE.SkinnedMesh | undefined;
  if (!head || !Array.isArray(head.material)) return;
  for (const material of head.material as THREE.MeshStandardMaterial[]) {
    if (material.name === 'boater lens') {
      material.vertexColors = false;
      material.color.set('#425858'); material.metalness = .71; material.roughness = .15;
      mirrorStreet(material);
      material.needsUpdate = true;
      continue;
    }
    const capMaterial = material.name === 'boater cap';
    if (!capMaterial && material.name !== 'boater skin') continue;
    const cut = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      cut.call(material,shader,renderer);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 tailorPoint;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntailorPoint=position;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 tailorPoint;')
        .replace('#include <color_fragment>', `#include <color_fragment>\n${capMaterial ? cap : skin}`);
    };
    material.customProgramCacheKey = () => capMaterial ? 'helmsman-canvas-cap' : 'helmsman-skin';
    material.needsUpdate = true;
  }
}
