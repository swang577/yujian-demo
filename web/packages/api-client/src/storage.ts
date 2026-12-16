import { request } from 'node:http';
import { Readable } from 'node:stream';
import { serverBaseUrl } from './client';

type StorageOptions = { method?: 'PUT'; headers?: Record<string, string>; body?: ArrayBuffer | Uint8Array<ArrayBuffer>; cache: 'no-store' };

/** Host-run Next cannot resolve Compose DNS. Keep the signed Host and path intact. */
export async function fetchStorage(input: string, options: StorageOptions): Promise<Response> {
  const url = new URL(input);
  if (process.env.APP_ENV !== 'local' || url.origin !== 'http://localstack:4566' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(serverBaseUrl()).hostname)) {
    return fetch(input, options);
  }
  return new Promise((resolve, reject) => {
    const body = options.body;
    const req = request({
      hostname: '127.0.0.1',
      port: 4566,
      path: url.pathname + url.search,
      method: options.method ?? 'GET',
      headers: { ...options.headers, host: url.host, ...(body ? { 'content-length': body.byteLength } : {}) },
      signal: AbortSignal.timeout(20_000),
    }, (res) => {
      const headers = new Headers();
      for (const key of ['etag', 'content-type']) {
        const value = res.headers[key];
        if (typeof value === 'string') headers.set(key, value);
      }
      const status = res.statusCode ?? 502;
      if (body || status === 204) res.resume();
      resolve(new Response(body || status === 204 ? null : Readable.toWeb(res) as ReadableStream, { status, headers }));
    });
    req.on('error', reject);
    req.end(body instanceof ArrayBuffer ? new Uint8Array(body) : body);
  });
}
