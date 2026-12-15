import { Vector4 } from 'three';
import type { BridgeRecord } from './bridges';
import { LEVEL } from './canal';

export interface BridgeWater {
  axis: Vector4;
  channels: Vector4[];
}

export const dryCrossing: BridgeWater = { axis: new Vector4(), channels: [] };
export const plazaWater: BridgeWater = { axis: new Vector4(), channels: [new Vector4(-1, 1, LEVEL, LEVEL)] };

export function bridgeWater(record: BridgeRecord): BridgeWater {
  const stations = record.stations;
  const start = stations[0],
    end = stations[stations.length - 1];
  const dx = end[0] - start[0],
    dz = end[1] - start[1],
    length = Math.hypot(dx, dz) || 1;
  const axis = new Vector4(start[0], start[1], dx / length, dz / length);
  const channels: Vector4[] = [];
  let run: Vector4 | undefined;
  for (const [x, z, , , level] of stations) {
    if (level === null) {
      run = undefined;
      continue;
    }
    const along = (x - start[0]) * axis.z + (z - start[1]) * axis.w;
    if (!run) {
      run = new Vector4(along - record.step, along + record.step, level, level);
      channels.push(run);
    }
    run.y = along + record.step;
    run.w = level;
  }
  return { axis, channels };
}
