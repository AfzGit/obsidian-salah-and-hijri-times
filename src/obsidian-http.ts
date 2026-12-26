import { requestUrl } from "obsidian";
import { fetchJson } from "./http";

/** Fetch JSON through Obsidian's cross-platform HTTP bridge with retry and named errors. */
export function requestJson<T>(url: URL | string, label: string): Promise<T> {
  return fetchJson<T>(
    async target => {
      const response = await requestUrl({
        url: target,
        method: "GET",
        headers: { Accept: "application/json" },
        throw: false,
      });
      return {
        status: response.status,
        json: response.status >= 200 && response.status < 300 ? response.json : undefined,
      };
    },
    url.toString(),
    label,
  );
}
