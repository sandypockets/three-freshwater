type DownloadProgress = (url: string, received: number, encoding: string | null) => void;
const observers = new Set<DownloadProgress>();

export function observeDownloads(report: DownloadProgress) {
  observers.add(report);
  return () => observers.delete(report);
}

export function fetchAsset(url: string, signal?: AbortSignal, reload = false) {
  return fetch(url, { signal, cache: reload ? 'reload' : 'default' });
}

/** The bytes at `url`, or an error if the answer is not good or the connection goes quiet. */
export async function download(url: string, idle = 15000, progress?: (received: number) => void, reload = false): Promise<Uint8Array<ArrayBuffer>> {
  const control = new AbortController();
  let timer = setTimeout(() => control.abort(), idle);
  const again = () => { clearTimeout(timer); timer = setTimeout(() => control.abort(), idle); };
  try {
    const response = await fetchAsset(url, control.signal, reload);
    if (!response.ok) throw new Error(`${response.status} for ${url}`);
    const encoding = response.headers.get('content-encoding');
    function received(length: number) {
      progress?.(length);
      for (const report of observers) report(url, length, encoding);
    }
    if (!response.body) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      received(bytes.length);
      return bytes;
    }
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      again();
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); length += value.length;
      received(length);
    }
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
    return bytes;
  } catch (error) {
    throw control.signal.aborted ? new Error(`Nothing came from ${url} for ${idle / 1000} s.`) : error;
  } finally { clearTimeout(timer); }
}

export function jsonAsset<T>(url: string) {
  return retryAsset(async attempt => {
    const bytes = await download(url, 30000, undefined, attempt > 0);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  });
}

export async function retryAsset<T>(request: (attempt: number) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try { return await request(attempt); }
    catch (error) {
      if (attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 350 * 2 ** attempt));
    }
  }
}
