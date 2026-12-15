export type Vec2 = [number, number];

export type Slot =
  | 'limestone'
  | 'concrete'
  | 'glass'
  | 'frame'
  | 'rivetedSteel'
  | 'bridgeStainless'
  | 'bridgeCopper'
  | 'bridgeSteel'
  | 'bridgeConcrete'
  | 'bridgeTimber'
  | 'bridgeWetConcrete'
  | 'bridgeAshlar'
  | 'bridgeMasonry'
  | 'bridgeWetMasonry'
  | 'bridgeAluminium'
  | 'trim'
  | 'water'
  | 'lamp'
  | 'glow'
  | 'lamplight'
  | 'beam'
  | 'festive'
  | 'bulb'
  | 'craft'
  | 'car'
  | 'vehicleGlass'
  | 'vehicleTrim'
  | 'skateway';

export interface Ground {
  xs: number[];
  zs: number[];
  surfaces: {
    kind: string;
    rings: Vec2[][];
    level?: number;
    canal?: boolean;
    drained?: number;
  }[];
  shores?: Vec2[][][];
}
