export const sprayMargin = 2.1;

export const runaboutWash = /* glsl */`
  varying vec4 propeller;
  varying vec2 entryLoads;
  float bell(float x) { return exp(-x*x); }
  vec4 planingWake(vec4 section, vec3 flow, sampler2D noiseMap) {
    float y = section.x, age = max(0.,section.z), speed = flow.x;
    float aft = speed*age;
    float stem = aft-propeller.z;
    float travel = max(0.,stem);
    float activeJet = smoothstep(-.28,.23,stem)*flow.y;
    float radius = .24+.32*sqrt(travel)+.14*travel/(1.+travel*.15);
    float bend = propeller.y*4.8*(1.-exp(-travel*.22));
    float lateral = y-propeller.x-bend;
    vec2 water = vec2(section.w+min(4.,age*5.),lateral);
    vec2 warp = texture2D(noiseMap,water*.038).gb-vec2(.5,.38);
    vec2 stream = water*vec2(.12,.31)+warp*.34;
    float whirl = texture2D(noiseMap,stream).g;
    float cells = texture2D(noiseMap,stream*2.3+.19*whirl).g;
    float across = lateral/radius + (warp.x+.42*(whirl-.5))*smoothstep(.0,3.,travel);
    float jet = activeJet*bell(across)*exp(-travel*.21);
    float shear = activeJet*bell((abs(across)-.86-.43*warp.y)/.42)*exp(-travel*.31);
    float boil = smoothstep(.22,.76,.56*whirl+.44*cells+.27*warp.y);
    float holes = smoothstep(.04,.43,cells+.4*whirl-.24);
    float drive = smoothstep(.5,8.,speed);
    float transom = drive*bell(y/.94)*bell((aft-.42)/.78);
    float height = -.052*transom+jet*(.129+.23*(whirl-.52)+.149*(cells-.53));
    height += shear*(.028+.084*boil);
    float spray = jet*(1.37+2.35*holes)+shear*(.27+1.62*boil);
    float cloud = activeJet*bell(across*.81)*exp(-travel*.16)*(.74+.64*holes);
    float fade = flow.z*(1.-smoothstep(.79,.99,abs(y)/section.y));
    #ifdef SURFACE_OVERLAY
      float flank = bell((abs(y)-section.y+${sprayMargin}*drive)/(.38+.28*sqrt(age)));
      float pressure = mix(entryLoads.x,entryLoads.y,step(0.,y));
      spray += drive*pressure*flank*(.36+.61*boil)*exp(-age*.81);
      cloud += drive*bell(across)*exp(-age*.62);
    #endif
    return vec4(height,spray,cloud,.9*jet+.56*shear)*fade;
  }
`;
