import { assetRoot } from '../src/shared/assetRoot';
import { observeDownloads } from '../src/shared/download';

declare const __FRESHWATER_DOWNLOAD_SIZES__: Record<string, { packed: number; unpacked: number }>;

export function trackRiverDownloads(report: (fraction: number) => void, sizes = __FRESHWATER_DOWNLOAD_SIZES__) {
  const files = new Map(Object.entries(sizes).map(([path, size]) => [
    `${assetRoot}/${path}`, { ...size, received: 0 },
  ]));
  const total = Object.values(sizes).reduce((sum, size) => sum + size.packed, 0);
  let loaded = 0;
  return observeDownloads((url, bytes, encoding) => {
    const file = files.get(url);
    if (!file) return;
    const size = encoding === 'gzip' ? file.unpacked : file.packed;
    const received = bytes >= size ? file.packed : Math.floor(bytes / size * file.packed);
    if (received <= file.received) return;
    loaded += received - file.received;
    file.received = received;
    report(loaded / total);
  });
}
