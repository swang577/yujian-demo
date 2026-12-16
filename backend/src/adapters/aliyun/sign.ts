import { createHash, createHmac, randomUUID } from 'node:crypto';

export function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/!/g, '%21').replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\*/g, '%2A');
}

export function rpcTimestamp(now = new Date()): string {
  return now.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function signRpc(params: Record<string, string>, accessKeySecret: string): string {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key] ?? '')}`)
    .join('&');
  const stringToSign = `POST&${percentEncode('/')}&${percentEncode(canonical)}`;
  return createHmac('sha1', `${accessKeySecret}&`).update(stringToSign).digest('base64');
}

export function formBody(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key] ?? '')}`)
    .join('&');
}

export function rpcParams(action: string, version: string, accessKeyId: string, extra: Record<string, string>): Record<string, string> {
  return {
    Action: action,
    Format: 'JSON',
    Version: version,
    AccessKeyId: accessKeyId,
    SignatureMethod: 'HMAC-SHA1',
    SignatureVersion: '1.0',
    SignatureNonce: randomUUID(),
    Timestamp: rpcTimestamp(),
    ...extra,
  };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function signAcs3(input: {
  method: string;
  uri: string;
  query: string;
  headers: Record<string, string>;
  body: string;
  accessKeyId: string;
  accessKeySecret: string;
}): { authorization: string } {
  const names = Object.keys(input.headers)
    .map((name) => name.toLowerCase())
    .sort();
  const canonicalHeaders = names.map((name) => `${name}:${input.headers[name]?.trim() ?? ''}\n`).join('');
  const signedHeaders = names.join(';');
  const canonical = [input.method, input.uri, input.query, canonicalHeaders, signedHeaders, sha256Hex(input.body)].join('\n');
  const stringToSign = `ACS3-HMAC-SHA256\n${sha256Hex(canonical)}`;
  const signature = createHmac('sha256', input.accessKeySecret).update(stringToSign).digest('hex');
  return { authorization: `ACS3-HMAC-SHA256 Credential=${input.accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}` };
}

export function acs3Headers(input: { action: string; version: string; host: string; accessKeyId: string; accessKeySecret: string; body: string }): Record<string, string> {
  const headers: Record<string, string> = {
    host: input.host,
    'content-type': 'application/json',
    'x-acs-action': input.action,
    'x-acs-version': input.version,
    'x-acs-date': rpcTimestamp(),
    'x-acs-signature-nonce': randomUUID(),
    'x-acs-content-sha256': sha256Hex(input.body),
  };
  const signed = signAcs3({
    method: 'POST',
    uri: '/',
    query: '',
    headers,
    body: input.body,
    accessKeyId: input.accessKeyId,
    accessKeySecret: input.accessKeySecret,
  });
  const outbound = { ...headers };
  delete outbound.host;
  return { ...outbound, authorization: signed.authorization };
}
