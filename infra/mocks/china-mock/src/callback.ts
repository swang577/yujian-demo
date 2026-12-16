const RETRY_DELAYS_MS = [0, 100, 300];

export async function deliverCallback(url: string, body: string, signature: string): Promise<void> {
  let lastError = "callback failed";
  for (const delayMs of RETRY_DELAYS_MS) {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    try {
      const response = await fetch(url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(2000),
        headers: {
          "content-type": "application/json",
          "X-Mock-Signature": signature,
        },
        body,
      });
      if (response.ok) {
        return;
      }
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "request failed";
    }
  }
  throw new Error(lastError);
}
