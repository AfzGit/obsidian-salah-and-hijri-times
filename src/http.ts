/**
 * Retry an idempotent JSON request through Obsidian's HTTP bridge.
 *
 * The prayer-times API answers `503` intermittently while one of its upstream
 * nodes is unhealthy; the same request usually succeeds on the next attempt.
 * Obsidian's `requestUrl` throws on every 4xx/5xx unless `throw: false` is
 * passed, which is why a transient failure used to surface as the raw
 * `Request failed, status 503` error with no retry.
 */

/** The parts of Obsidian's response the retry helper needs. */
export interface HttpResult {
  status: number;
  json?: unknown;
}

/** One HTTP attempt, so tests can script responses without a network. */
export type HttpFetch = (url: string) => Promise<HttpResult>;

/** Delay between attempts, injectable so tests do not actually wait. */
export type Sleep = (ms: number) => Promise<void>;

/** Statuses worth retrying: rate limits and upstream/proxy failures. */
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Three attempts turn this API's frequent single-request 503 into a rare miss. */
export const HTTP_ATTEMPTS = 3;

/** Short backoff; the app is waiting, so attempts stay close together. */
export const HTTP_RETRY_DELAY_MS = 400;

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

const realSleep: Sleep = ms => new Promise<void>(resolve => {
  // `window.setTimeout` keeps the timer bound to the popout window; tests always
  // inject their own sleep, so this never runs under Node.
  window.setTimeout(resolve, ms);
});

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

/**
 * Fetch JSON, retrying transient failures.
 *
 * A non-retryable status (a real `404`, for example) throws immediately so a
 * genuine request error is not repeated three times. The thrown message names
 * the service and status instead of leaking Obsidian's generic text.
 */
export async function fetchJson<T>(
  fetchOnce: HttpFetch,
  url: string,
  label: string,
  options: { attempts?: number; sleep?: Sleep } = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? HTTP_ATTEMPTS);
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
