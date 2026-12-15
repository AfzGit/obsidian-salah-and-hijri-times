import { Notice, requestUrl } from "obsidian";
import type { Coordinates } from "./types";
import { parseIpLocation } from "./coordinates";

type Provider = {
  name: string;
  load: () => Promise<{ coordinates: Coordinates; name: string }>;
};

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

function firstSuccessful<T>(promises: Array<Promise<T>>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!promises.length) {
      reject(new Error("No location providers are available."));
      return;
    }
    let remaining = promises.length;
    for (const promise of promises) {
      promise.then(resolve, () => {
        if (--remaining === 0) reject(new Error("Every location provider failed."));
      });
    }
  });
}

async function loadProvider(url: string, check: (data: Record<string, unknown>) => void): Promise<{ coordinates: Coordinates; name: string }> {
  const response = await requestUrl({ url, method: "GET" });
  if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}.`);
  const data = response.json as Record<string, unknown>;
  check(data);
  return parseIpLocation(data);
}

export async function detectLocation(announceSuccess = true): Promise<{ coordinates: Coordinates; name: string }> {
  const providers: Provider[] = [
    {
      name: "ipwho.is",
      load: () => loadProvider("https://ipwho.is/", data => {
        if (data.success === false) throw new Error("ipwho.is could not locate this network.");
      }),
    },
    {
      name: "ipapi.co",
      load: () => loadProvider("https://ipapi.co/json/", data => {
        if (data.error) throw new Error(typeof data.reason === "string" ? data.reason : "ipapi.co could not locate this network.");
      }),
    },
  ];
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
