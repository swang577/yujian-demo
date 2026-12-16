/** A provider that does not answer must not hold a refund claim or a request open for ever. */
const TIMEOUT_MS = 15_000;

export async function postSigned(url: string, body: string, headers: Record<string, string>): Promise<string> {
  const response = await fetch(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Provider request failed with status ${response.status}`);
  return response.text();
}

export async function getSigned(url: string, headers: Record<string, string>): Promise<string> {
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Provider request failed with status ${response.status}`);
  return response.text();
}

export function parseJson(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null) throw new Error('Provider response was empty');
  return parsed as Record<string, unknown>;
}

export function filled(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}
