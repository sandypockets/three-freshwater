export const pontoonWash = `
  vec4 pontoonWash(vec4 section, vec3 flow, sampler2D noiseMap) {
    float speed = flow.x, t = max(0.,section.z), y = section.x;
    float aft = speed*t, shaft = aft-propeller.z, travel = max(0.,shaft);
    float ahead = smoothstep(.12,.34,propeller.z);
    float drive = smoothstep(.55,8.,speed);
    float load = sqrt(max(0.,flow.y));
    float reach = 1.-exp(-travel*.31);
    float centre = propeller.x+propeller.y*(min(0.,shaft)+3.35*reach);
    float width = (.196+.19*travel+.42*reach)*(.86+.29*load);
    vec2 parcel = vec2(section.w+load*3.5*(1.-exp(-t*1.53)),y-centre);
    vec2 eddy = texture2D(noiseMap,parcel*.052).gb-vec2(.5,.38);
    vec2 p = parcel*vec2(.106,.27)+eddy*.17;
    float whirl = texture2D(noiseMap,p).g-.5;
    vec2 cells = texture2D(noiseMap,p*1.93+whirl*.084).gb-vec2(.5,.38);
    float tear = smoothstep(-.26,.28,.84*whirl+.57*cells.x+.44*eddy.y);
    float blend = smoothstep(.02,.82,shaft)*(1.-smoothstep(1.6,4.1,shaft));
    float shear = clamp(1.15*eddy.y+.81*whirl-.74*cells.x+.46*propeller.y,-.85,.85);
    float across = (y-centre)/width+(eddy.x+.51*whirl)*(.16+reach*.87)+.58*shear*blend;
    float core = bell(across*1.17);
    float shoulder = bell((abs(across)-.92-.45*cells.y)/(.41+.22*reach));
    float thrust = load*smoothstep(-.19,.31,shaft)*exp(-travel*.16);
    float rise = smoothstep(.09,1.64,shaft+.41*whirl+.72*cells.y*blend);
    float curl = .96+.46*shear*clamp(across,-1.,1.)*blend;
    float wash = thrust*((.23+1.06*rise)*core+curl*shoulder);
    float trough = bell((shaft-.31)/.6)*core;
    float boil = wash*(.13+.163*whirl+.135*cells.x)-.082*thrust*trough;
    float spray = wash*(.94+2.89*tear);
    float cloud = load*smoothstep(-.21,.31,shaft)*bell(across*.78)*exp(-travel*.08)*(.84+.75*tear);
    float bubbles = load*bell(across*.84)*rise*exp(-t*.55)*(.19+.48*tear);
    float lane = abs(y)+(.07+.29*reach)*eddy.x;
    float outflow = bell((lane-1.27-.59*reach)/(.096+.23*sqrt(t)));
    float tunnel = bell((lane-.47-.58*reach)/(.124+.21*sqrt(t)));
    float exitFlow = drive*smoothstep(.85,2.15,aft)*exp(-t*1.37)*(.39*outflow+1.1*tunnel);
    #ifdef SURFACE_OVERLAY
      exitFlow += drive*bell((aft-.83)/.76)*(.56*outflow+1.1*tunnel);
    #endif
    float through = exitFlow*(.24+1.86*tear);
    float height = boil+exitFlow*(.043+.11*whirl+.096*cells.x);
    return vec4(height,spray+through+bubbles,cloud+.54*exitFlow,.96*wash+.46*through)*ahead;
  }
`;
