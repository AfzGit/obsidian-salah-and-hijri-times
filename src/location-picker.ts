import { App, requestUrl, SuggestModal } from "obsidian";
import { addInlineIcon } from "./ui-icons";

export interface GeocodedPlace {
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
  country?: string;
  country_code?: string;
}

type GeocodingResponse = { results?: GeocodedPlace[] };

const SEARCH_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("Location search timed out.")), ms);
    promise.then(
      value => { window.clearTimeout(timer); resolve(value); },
      (error: unknown) => { window.clearTimeout(timer); reject(error instanceof Error ? error : new Error(String(error))); },
    );
  });
}

export class LocationSearchModal extends SuggestModal<GeocodedPlace> {
  private searchVersion = 0;
  private debounceTimer = 0;
  private resolveDebounce: (() => void) | null = null;

  constructor(app: App, private readonly onChoose: (place: GeocodedPlace) => void) {
    super(app);
    this.setPlaceholder("Search for a city, town, or postal code");
    this.emptyStateText = "Type at least two characters to search.";
  }

  private waitForDebounce(): Promise<void> {
    if (this.debounceTimer) window.clearTimeout(this.debounceTimer);
    this.resolveDebounce?.();
    return new Promise(resolve => {
      this.resolveDebounce = resolve;
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = 0;
        if (this.resolveDebounce === resolve) this.resolveDebounce = null;
        resolve();
      }, 150);
    });
  }

  async getSuggestions(query: string): Promise<GeocodedPlace[]> {
    const term = query.trim();
    const version = ++this.searchVersion;
    if (term.length < 2) return [];

    await this.waitForDebounce();
    if (version !== this.searchVersion) return [];

    const params = new URLSearchParams({ name: term, count: "12", language: "en", format: "json" });
    try {
      const response = await withTimeout(requestUrl({
        url: "https://geocoding-api.open-meteo.com/v1/search?" + params.toString(),
        method: "GET",
      }), SEARCH_TIMEOUT_MS);
      if (version !== this.searchVersion) return [];
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}.`);
      const result = response.json as GeocodingResponse | null;
      const results = Array.isArray(result?.results) ? result.results : [];
      return results.filter(place =>
        Number.isFinite(place.latitude) && Number.isFinite(place.longitude),
      );
    } catch (error) {
      console.warn("Location search failed.", error);
      return [];
    }
  }

  onClose(): void {
    super.onClose();
    this.searchVersion++;
    if (this.debounceTimer) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = 0;
    }
    this.resolveDebounce?.();
    this.resolveDebounce = null;
  }

  renderSuggestion(place: GeocodedPlace, element: HTMLElement) {
    const row = element.createDiv({ cls: "salah-location-suggestion" });
    addInlineIcon(row, "map-pin");
    const body = row.createDiv();
    body.createDiv({ text: place.name });
    const context = [place.admin1, place.country].filter(Boolean).join(", ");
    if (context) body.createEl("small", { text: context });
  }

  onChooseSuggestion(place: GeocodedPlace) {
    this.onChoose(place);
  }
}
