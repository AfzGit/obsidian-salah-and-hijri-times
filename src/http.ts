export interface HttpResult {
  status: number;
  json?: unknown;
}

export type HttpFetch = (url: string) => Promise<HttpResult>;

export type Sleep = (ms: number) => Promise<void>;

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

export const HTTP_ATTEMPTS = 3;

export const HTTP_RETRY_DELAY_MS = 400;

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

const realSleep: Sleep = ms => new Promise<void>(resolve => {
  if (typeof window === "undefined") {
    void Promise.resolve().then(resolve);
    return;
  }
  window.setTimeout(resolve, ms);
});

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

export async function fetchJson<T>(
  fetchOnce: HttpFetch,
  url: string,
  label: string,
  options: { attempts?: number; sleep?: Sleep } = {},
): Promise<T> {
  const requestedAttempts = options.attempts ?? HTTP_ATTEMPTS;
  const attempts = Number.isFinite(requestedAttempts) ? Math.max(1, Math.floor(requestedAttempts)) : HTTP_ATTEMPTS;
  const sleep = options.sleep ?? realSleep;
  let lastError = new Error(`${label} request failed.`);

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let retryable = true;
    try {
      const result = await fetchOnce(url);
      if (isSuccess(result.status)) {
        if (result.json === undefined) throw new Error(`${label} returned an empty response.`);
        return result.json as T;
      }
      retryable = isRetryableStatus(result.status);
      lastError = retryable
        ? new Error(`${label} is temporarily unavailable (HTTP ${result.status})${attempts > 1 ? `; tried ${attempts} times` : ""}.`)
        : new Error(`${label} rejected the request (HTTP ${result.status}).`);
      if (!retryable) throw lastError;
    } catch (error) {
      // A network or parse failure is worth another attempt; a rejected
      // request was already converted to a non-retryable error above.
      if (!retryable) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
    }
    if (attempt < attempts) await sleep(HTTP_RETRY_DELAY_MS * attempt);
  }

  throw lastError;
}
