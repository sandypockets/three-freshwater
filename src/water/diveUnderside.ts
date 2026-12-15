import * as THREE from 'three';
import { diveLight, scattering } from '../underwater/diveMaterials';
import { daylightColour, fresnel, uniformTime, wetRefraction } from '../underwater/diveOptics';
import { probeLookup, type SurfaceProbe } from '../reflections/diveProbe';
import { surfaceVertex, surfaceWaves, wakeUniforms } from './diveSurface';

const underside = `
  varying vec3 world;
  uniform float diveLevel,diveDay;
  ${surfaceWaves}${probeLookup}${fresnel}${daylightColour}${wetRefraction}${scattering}
  vec3 normalAt(vec2 slope){return normalize(vec3(-slope.x,1.,-slope.y));}
  vec2 fieldSlope(vec2 p,float pixel){
    return longWave(p).yz+wakeWave(p).yz+fineSlope(p,pixel,gustAt(p));
  }
  vec3 reflectedWater(vec3 hit,vec3 outgoing,float lod,float pixel){
    vec3 river=waterLight(hit,outgoing,lod);
    if(outgoing.y<-.26||outgoing.y>.52||length(cameraPosition-hit)>8.)return river;
    float previous=.035;
    for(int i=0;i<5;i++){
      float stepM=.10*exp2(float(i));
      vec3 sampleAt=hit+outgoing*stepM;
      float gap=sampleAt.y-diveLevel-surfaceY(sampleAt.xz,length(sampleAt.xz-cameraPosition.xz));
      if(gap>.002){
        vec3 inside=hit+outgoing*previous;
        float from=inside.y-diveLevel-surfaceY(inside.xz,length(inside.xz-cameraPosition.xz));
        vec3 nextHit=mix(inside,sampleAt,clamp(-from/max(.0001,gap-from),0.,1.));
        vec2 nextSlope=fieldSlope(nextHit.xz,max(pixel,.012));
        vec4 escaped=throughFacet(nextHit,outgoing,normalAt(nextSlope),lod+.6);
        if(escaped.a>.001)return mix(river,escaped.rgb/max(.001,escaped.a),escaped.a*exp(-stepM*.10));
        return waterLight(nextHit,reflect(outgoing,normalAt(nextSlope)),lod+.7);
      }
      previous=stepM;
    }
    return river;
  }
  void main(){
    vec3 path=world-cameraPosition;
    vec3 ray=normalize(path);
    float pixel=min(.7,length(fwidth(world.xz)));
    vec2 slope=fieldSlope(world.xz,pixel);
    vec3 n=normalAt(slope);
    float cosine=dot(ray,n);
    float lod=clamp(log2(1.+pixel*19.),.18,3.4);
    vec4 air=throughFacet(world,ray,n,lod);
    if(cosine>.49&&length(path)<4.){
      vec2 along=normalize(ray.xz+vec2(.0001,0.)),lateral=vec2(-along.y,along.x);
      float pupil=.0023+.0011*(1.-diveDay);
      vec2 footprint=pupil*(along/max(.20,abs(ray.y))+.62*lateral);
      vec2 left=fieldSlope(world.xz-footprint,pixel),right=fieldSlope(world.xz+footprint,pixel);
      air=.46*air+.27*(throughFacet(world,ray,normalAt(left),lod)+throughFacet(world,ray,normalAt(right),lod));
    }
    vec3 surface=air.rgb;
    if(air.a<.997){
      vec3 bounce=reflect(ray,n);
      surface+=(1.-air.a)*reflectedWater(world,bounce,clamp(.6+lod,.6,4.),pixel);
    }
    gl_FragColor=vec4(waterPath(surface,world),1.);
    #include <colorspace_fragment>
  }`;

export function underwaterSheet(geometry: THREE.BufferGeometry, air: SurfaceProbe, water: SurfaceProbe) {
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniformTime, ...wakeUniforms, ...air.uniforms, ...water.uniforms,
      diveHaze: diveLight.haze, extinction: diveLight.extinction, diveSun: diveLight.sun,
      lampAt: diveLight.lampAt, lampAim: diveLight.lampAim, lampOn: diveLight.lampOn,
    },
    side: THREE.BackSide,
    vertexShader: surfaceVertex,
    fragmentShader: underside,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
