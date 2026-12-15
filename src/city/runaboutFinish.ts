import * as THREE from 'three';

const graphics = new Map<string, THREE.CanvasTexture>();

function paintGraphic(key: 'outboard' | 'transom' | 'hull') {
  const cached = graphics.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 192;
  const g = canvas.getContext('2d')!;
  const foil = g.createLinearGradient(0, 12, 0, 180);
  foil.addColorStop(0, '#fcf8e9'); foil.addColorStop(.48, '#d2dee1');
  foil.addColorStop(.51, '#adbfc6'); foil.addColorStop(1, '#edf1ed');
  g.fillStyle = foil;
  if (key === 'transom') {
    g.textAlign = 'center'; g.font = 'italic bold 148px Arial'; g.fillText('V6',256,137);
    g.fillStyle = '#c4864b'; g.fillRect(165,154,182,7);
  } else if (key === 'outboard') {
    g.translate(90, 0); g.transform(1, 0, -.16, 1, 0, 0);
    g.font = '900 145px Arial'; g.fillText('135', 0, 133);
    g.fillStyle = '#c4864b'; g.fillRect(5, 150, 76, 8);
    g.fillStyle = '#dfe6e3'; g.font = 'bold 23px Arial'; g.fillText('O U T B O A R D', 99, 164);
  } else {
    g.font = 'italic bold 115px Georgia'; g.fillText('Rideau', 25, 139);
    g.fillStyle = '#d3a875'; g.fillRect(40, 154, 282, 4);
    g.fillStyle = foil; g.font = 'bold 40px Arial'; g.fillText('6.4', 395, 134);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  graphics.set(key, texture);
  return texture;
}

const topsides = /* glsl */`
  float station = clamp((finishAt.x+2.75)/5.90,0.,1.);
  float line = .20+.16*station+.30*pow(station,2.8);
  float below = finishAt.y-line;
  float aa = max(.0008,fwidth(below));
  float flank = smoothstep(.13,.30,abs(finishAt.z));
  float cove = smoothstep(-aa,aa,below)* (1.-smoothstep(.050-.032*station-aa,.050-.032*station+aa,below));
  float fillet = 1.-smoothstep(.004,.004+aa,abs(below+.016));
  diffuseColor.rgb = mix(diffuseColor.rgb*.62,diffuseColor.rgb,smoothstep(-aa,aa,below));
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.045,.128,.176),cove*flank);
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.52,.34,.17),fillet*flank);
  vec2 stamp = vec2(.5+(finishAt.x+1.98)*sign(finishAt.z)/.81,(finishAt.y-.43)/.28);
`;

const cowling = /* glsl */`
  float across = abs(finishAt.z);
  float side = smoothstep(.13,.225,across);
  float rake = finishAt.y-.58-.13*(finishAt.x+.35);
  float aa = max(.001,fwidth(rake));
  float sweep = smoothstep(-.048-aa,-.048+aa,rake)*(1.-smoothstep(-aa,aa,rake));
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.075,.154,.185),sweep*side);
  float tracer = 1.-smoothstep(.006,.006+aa,abs(rake+.060));
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.51,.33,.17),tracer*side);
  vec2 flankStamp = vec2(.5+(finishAt.x+.35)*sign(finishAt.z)/.62,(finishAt.y-.627)/.255);
  vec2 rearStamp = vec2(.5+finishAt.z/.425,(finishAt.y-.66)/.19);
  bool sternFace = finishAt.x < -.68 && across < .218;
  vec2 stamp = sternFace ? rearStamp : flankStamp;
`;

function finishFootwell(material: THREE.MeshPhysicalMaterial) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 sole;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nsole=position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 sole;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (sole.y>.18) {
          float halfWidth = .263-.103*(sole.x-1.07);
          float edge = min(min(sole.x-1.13,2.09-sole.x),halfWidth-abs(sole.z));
          float aa = max(.001,fwidth(edge));
          float binding = smoothstep(.019-aa,.019+aa,edge);
          float rib = cos(sole.z*145.)*(1.-smoothstep(.009,.024,fwidth(sole.z)));
          diffuseColor.rgb *= mix(vec3(.64),vec3(4.75,4.40,3.94)*(.94+.11*rib),binding);
        }`);
  };
  material.customProgramCacheKey = () => 'runabout-bow-mat';
}

export function finishRunabout(material: THREE.MeshPhysicalMaterial) {
  if (material.name === 'carpet') return finishFootwell(material);
  const engine = material.name === 'motor_cowl';
  if (!engine && material.name !== 'gelcoat_colour') return;
  material.color.set(engine ? '#243039' : '#183e59');
  material.metalness = engine ? .42 : .49;
  material.roughness = engine ? .27 : .31;
  material.clearcoatRoughness = engine ? .11 : .095;
  const wetFinish = material.onBeforeCompile;
  const graphic = paintGraphic(engine ? 'outboard' : 'hull');
  const rear = engine ? paintGraphic('transom') : undefined;
  material.onBeforeCompile = (shader, renderer) => {
    wetFinish.call(material, shader, renderer);
    shader.uniforms.finishGraphic = { value: graphic };
    if (rear) shader.uniforms.rearGraphic = { value: rear };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 finishAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nfinishAt=position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 finishAt; uniform sampler2D finishGraphic, rearGraphic;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${engine ? cowling : topsides}
        vec4 foil = ${engine ? 'sternFace ? texture2D(rearGraphic,clamp(stamp,0.,1.)) :' : ''} texture2D(finishGraphic,clamp(stamp,0.,1.));
        diffuseColor.rgb = mix(diffuseColor.rgb,foil.rgb,foil.a);
      `);
  };
  material.customProgramCacheKey = () => engine ? 'runabout-engine-enamel' : 'runabout-topsides';
}
