import { Notice, requestUrl } from "obsidian";
import type { Coordinates } from "./types";
import { parseIpLocation, type IpLocationPayload } from "./coordinates";

type Provider = {
  name: string;
  load: () => Promise<{ coordinates: Coordinates; name: string }>;
};

/** Per-provider budget; without this a stalled request blocks startup and fallback. */
const PROVIDER_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, provider: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error(`${provider} timed out after ${PROVIDER_TIMEOUT_MS / 1000} seconds.`)),
      PROVIDER_TIMEOUT_MS,
    );
    promise.then(
      value => { window.clearTimeout(timer); resolve(value); },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Resolve with the first successful provider, rejecting only if every attempt fails. */
function firstSuccessful<T>(promises: Array<Promise<T>>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!promises.length) {
      reject(new Error("No location providers are available."));
      return;
    }
    let remaining = promises.length;
    for (const promise of promises) {
      promise.then(resolve, () => {
        remaining--;
        if (remaining === 0) reject(new Error("Every location provider failed."));
      });
    }
  });
}

/**
 * Detect a coarse location from the network's public IP address.
 * Uses Obsidian's native HTTP bridge for desktop/mobile CORS compatibility.
 */
export async function detectLocation(announceSuccess = true): Promise<{ coordinates: Coordinates; name: string }> {
  const providers: Provider[] = [
    {
      name: "ipwho.is",
      load: async () => {
        const response = await requestUrl({ url: "https://ipwho.is/", method: "GET" });
        if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}.`);
        const data = response.json as IpLocationPayload;
        if (data?.success === false) throw new Error("ipwho.is could not locate this network.");
        return parseIpLocation(data);
      },
    },
    {
      name: "ipapi.co",
      load: async () => {
        const response = await requestUrl({ url: "https://ipapi.co/json/", method: "GET" });
        if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}.`);
        const data = response.json as IpLocationPayload & { reason?: string };
        if (data?.error) throw new Error(typeof data.reason === "string" ? data.reason : "ipapi.co could not locate this network.");
        return parseIpLocation(data);
      },
    },
  ];

  // Race the providers: first-run detection can otherwise stall for twice the
  // timeout when one provider is unreachable. Each provider validates its own
  // payload before resolving, so a malformed response cannot win.
  const attempts = providers.map(provider =>
    withTimeout(provider.load(), provider.name).catch((error: unknown) => {
      console.debug(`Salah & Hijri Times: ${provider.name} location lookup failed.`, error);
      throw error;
    }),
  );
  try {
    const result = await firstSuccessful(attempts);
    if (announceSuccess) new Notice("Approximate location detected: " + result.name + ". Review it in settings.", 10_000);
    return result;
  } catch {
    new Notice("Automatic location detection failed. Enter latitude and longitude in plugin settings.", 10_000);
    throw new Error("No IP location provider returned valid coordinates.");
  }
}
