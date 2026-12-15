import { decodeGrid } from '../shared/gridCompression';
import { assetRoot } from '../shared/assetRoot';
import { fetchPacked } from '../shared/landmarks';
import { LEVEL } from '../environment/canal';

export const RIVER_LEVEL = -.72;
export type Waterway = 'river' | 'canal' | 'deschenes';
export type DiveView = 'float' | 'waterline' | 'pier';
export type DiveGear = 'scuba' | 'sub';
export interface DiveSite {
  name: string;
  water: Waterway;
  x: number;
  z: number;
  heading: number;
  pierView?: { at: [number, number]; heading: number; pitch: number };
  floatAt?: [number, number];
  waterlineAt?: [number, number];
}
export const diveSites: DiveSite[] = [
  { name: 'Alexandra Bridge', water: 'river', x: -47, z: 506, heading: 2.75, waterlineAt: [-32.7, 500.1], floatAt: [46, 494], pierView: { at: [-50.5, 498.5], heading: 2.39, pitch: .24 } },
  { name: 'Rideau Canal · Flora Footbridge', water: 'canal', x: 1048, z: -2503, heading: -1.55 },
  { name: 'Dow’s Lake', water: 'canal', x: 3004, z: -1950, heading: -0.85 },
  { name: 'Kettle Island', water: 'river', x: -4780, z: 735, heading: 2.7 },
  { name: 'Lac Deschênes · Britannia Bay', water: 'deschenes', x: 11557, z: 3776, heading: -2.2 },
];

export class DiveWater {
  readonly surface: number;
  private chart?: HTMLCanvasElement;
  private readonly samples: Uint16Array;
  private readonly x: number;
  private readonly z: number;
  private readonly width: number;
  private readonly height: number;
  private readonly cell: number;
  constructor(
    readonly id: Waterway,
    buffer: ArrayBuffer,
  ) {
    [this.x, this.z, this.width, this.height, this.cell] = new Int32Array(buffer, 0, 5);
    this.samples = new Uint16Array(buffer, 20);
    if (this.width * this.height !== this.samples.length || this.cell <= 0) throw Error('Incomplete water-depth grid');
    this.surface = id === 'canal' ? LEVEL : id === 'deschenes' ? 16.53 : RIVER_LEVEL;
  }
  depth(x: number, z: number) {
    const gx = (x - this.x) / this.cell,
      gz = (z - this.z) / this.cell;
    const i = Math.floor(gx),
      j = Math.floor(gz);
    if (i < 0 || j < 0 || i + 1 >= this.width || j + 1 >= this.height) return 0;
    const n = j * this.width + i,
      u = gx - i,
      v = gz - j,
      s = this.samples;
    return (
      ((s[n] * (1 - u) + s[n + 1] * u) * (1 - v) + (s[n + this.width] * (1 - u) + s[n + this.width + 1] * u) * v) * 0.01
    );
  }
  drawChart(context: CanvasRenderingContext2D, x: number, z: number, reach: number) {
    const step = 2,
      cell = this.cell * step;
    if (!this.chart) {
      const chart = document.createElement('canvas');
      chart.width = Math.ceil(this.width / step);
      chart.height = Math.ceil(this.height / step);
      const pen = chart.getContext('2d')!;
      const image = pen.createImageData(chart.width, chart.height);
      const interval = this.id === 'canal' ? 100 : 200;
      for (let j = 0; j < chart.height; j++)
        for (let i = 0; i < chart.width; i++) {
          const n = (j * this.width + i) * step;
          const depth = this.samples[n];
          if (!depth) continue;
          const band = Math.floor(depth / interval);
          const line =
            (i > 0 && Math.floor(this.samples[n - step] / interval) !== band) ||
            (j > 0 && Math.floor(this.samples[n - step * this.width] / interval) !== band);
          const shade = Math.exp(-depth / (interval * 2.6));
          const pixel = (j * chart.width + i) * 4;
          image.data[pixel] = 19 + 31 * shade + (line ? 36 : 0);
          image.data[pixel + 1] = 51 + 64 * shade + (line ? 32 : 0);
          image.data[pixel + 2] = 65 + 53 * shade + (line ? 24 : 0);
          image.data[pixel + 3] = 255;
        }
      pen.putImageData(image, 0, 0);
      this.chart = chart;
    }
    const left = Math.max(0, Math.floor((x - reach - this.x) / cell)),
      top = Math.max(0, Math.floor((z - reach - this.z) / cell));
    const width = Math.min(this.chart.width, Math.ceil((x + reach - this.x) / cell)) - left;
    const height = Math.min(this.chart.height, Math.ceil((z + reach - this.z) / cell)) - top;
    if (width > 0 && height > 0)
      context.drawImage(
        this.chart,
        left,
        top,
        width,
        height,
        this.x + (left - 0.25) * cell,
        this.z + (top - 0.25) * cell,
        width * cell,
        height * cell,
      );
  }
  bed(x: number, z: number) {
    return this.surface - this.depth(x, z);
  }
}
const loads = new Map<Waterway, Promise<DiveWater>>();
export function loadDiveWater(id: Waterway) {
  let load = loads.get(id);
  if (!load) {
    load = fetchPacked(`${assetRoot}/dive-${id}.bin.gz`, 300000, () => {})
      .then(decodeGrid)
      .then((bytes) => new DiveWater(id, bytes))
      .catch((error) => {
        loads.delete(id);
        throw error;
      });
    loads.set(id, load);
  }
  return load;
}
