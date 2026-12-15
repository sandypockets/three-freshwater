import { diveLight } from './diveMaterials';
import { waveUniforms } from '../waves/diveWaves';

export const daylightColour = `
  vec3 exposed(vec3 radiance){
    vec3 c=max(vec3(0.),radiance);
    return c*(1.+c*.08)/(1.+c*.46);
  }`;
export const fresnel = `
  float fresnelWater(float cosine,float eta){
    float sin2=eta*eta*(1.-cosine*cosine);
    if(sin2>=1.)return 1.;
    float tr=sqrt(1.-sin2);
    float s=(eta*cosine-tr)/(eta*cosine+tr);
    float p=(cosine-eta*tr)/(cosine+eta*tr);
    return .5*(s*s+p*p);
  }`;
export const uniformTime = { diveTime: diveLight.time, diveLevel: diveLight.level, diveDay: diveLight.day, ...waveUniforms };

export const wetRefraction = `
  vec4 throughFacet(vec3 hit,vec3 ray,vec3 normal,float lod){
    float cosI=clamp(dot(ray,normal),0.,1.);
    float discriminant=1.-1.333*1.333*(1.-cosI*cosI);
    if(discriminant<=0.)return vec4(0.);
    vec3 outgoing=1.333*ray+(sqrt(discriminant)-1.333*cosI)*normal;
    float pass=1.-fresnelWater(cosI,1.333);
    float magnification=clamp(-.35*log2(discriminant),0.,2.0);
    return vec4(exposed(airLight(hit,outgoing,lod+magnification))*pass,pass);
  }`;
