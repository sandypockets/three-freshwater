import { download } from './download';
/** Fetches a gzipped file, reporting progress against its `expected` unpacked size. Some servers unpack `.gz` files in transit and some send them as they are, so the bytes decide. */
export async function fetchPacked(url: string, expected: number, report: (fraction: number) => void, reload = false) {
  const bytes = await download(url, 30000, received => report(Math.min(1, received / expected)), reload);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes.buffer;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
