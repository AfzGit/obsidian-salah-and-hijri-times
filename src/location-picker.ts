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

/** Search Open-Meteo's GeoNames-backed geocoding service and return selectable places. */
/** Searchable place picker; sequence numbers discard stale results after newer input. */
export class LocationSearchModal extends SuggestModal<GeocodedPlace> {
  private searchVersion = 0;
  private debounceTimer = 0;
  private resolveDebounce: (() => void) | null = null;

  constructor(app: App, private readonly onChoose: (place: GeocodedPlace) => void) {
    super(app);
    this.setPlaceholder("Search for a city, town, or postal code");
    this.emptyStateText = "Type at least two characters to search.";
  }

  /**
   * Trailing debounce for input. Starting a newer query resolves the previous
   * wait immediately so superseded `getSuggestions()` calls cannot pile up.
   */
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

  /** Debounce the remote search, then validate its results before displaying them. */
  async getSuggestions(query: string): Promise<GeocodedPlace[]> {
    const term = query.trim();
    const version = ++this.searchVersion;
    if (term.length < 2) return [];

    await this.waitForDebounce();
    if (version !== this.searchVersion) return [];

    const params = new URLSearchParams({ name: term, count: "12", language: "en", format: "json" });
    try {
      const response = await requestUrl({
        url: "https://geocoding-api.open-meteo.com/v1/search?" + params.toString(),
        method: "GET",
      });
      if (version !== this.searchVersion) return [];
      const result = response.json as GeocodingResponse;
      return (result.results || []).filter(place =>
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
