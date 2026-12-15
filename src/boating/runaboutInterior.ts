import * as THREE from 'three';
import type { Boat } from './boat';
import type { BoatMeta } from './boatAsset';

type Sections = NonNullable<BoatMeta['sections']>;
const stations = 9;
const levels = [.015, .18, .32, .65];
const profile = Array.from({length:stations}, () => new THREE.Vector4());
const offsets = new Float32Array(stations);
let fitted: Sections | undefined;

export const cockpitUniforms = {
  cockpitLocal: { value: new THREE.Matrix4() },
  cockpitActive: { value: false },
  cockpitWidth: { value: profile },
  cockpitStation: { value: offsets },
  cockpitFitted: { value: false },
};

function insideWidth(section: Sections[number], height: number) {
  let width = 0;
  for (let i=1; i<section.points.length; i++) {
    const [a,low] = section.points[i-1], [b,high] = section.points[i];
    if ((low>height) !== (high>height)) width = Math.max(width,THREE.MathUtils.lerp(a,b,(height-low)/(high-low)));
  }
  return Math.max(0,width-.026);
}

export function setCockpit(boat?: Boat, sections?: Sections) {
  cockpitUniforms.cockpitActive.value = boat?.spec.id === 'runabout';
  if (!boat || !cockpitUniforms.cockpitActive.value) return;
  cockpitUniforms.cockpitLocal.value.makeRotationFromQuaternion(boat.orientation).setPosition(boat.position).invert();
  if (sections === fitted) return;
  fitted = sections;
  cockpitUniforms.cockpitFitted.value = sections?.length === stations;
  if (!sections || !cockpitUniforms.cockpitFitted.value) return;
  sections.forEach((section,i) => {
    offsets[i] = section.x;
    profile[i].fromArray(levels.map(height => insideWidth(section,height)));
  });
}

export const cockpitVolume = `
  uniform mat4 cockpitLocal;
  uniform bool cockpitActive, cockpitFitted;
  uniform vec4 cockpitWidth[${stations}];
  uniform float cockpitStation[${stations}];

  float dryHalfBeam(vec3 p) {
    if (!cockpitFitted) return 1.04-.11*pow(max(0.,p.x-.15),2.);
    vec4 widths = cockpitWidth[0];
    for (int i=1; i<${stations}; i++) {
      if (p.x <= cockpitStation[i]) {
        float t = (p.x-cockpitStation[i-1])/(cockpitStation[i]-cockpitStation[i-1]);
        widths = mix(cockpitWidth[i-1],cockpitWidth[i],clamp(t,0.,1.));
        break;
      }
    }
    vec3 blends = clamp((p.y-vec3(${levels.slice(0,3)}))/(vec3(${levels.slice(1)})-vec3(${levels.slice(0,3)})),0.,1.);
    return widths.x + dot(widths.yzw-widths.xyz,blends);
  }

  bool inCockpit(vec3 world, float margin) {
    if (!cockpitActive) return false;
    vec3 p = (cockpitLocal*vec4(world,1.)).xyz;
    if (p.x < -2.39-margin || p.x > 2.75+margin || p.y < .015-margin) return false;
    return abs(p.z) < dryHalfBeam(p)+margin;
  }
`;
