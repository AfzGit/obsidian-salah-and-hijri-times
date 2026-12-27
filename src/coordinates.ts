import type { Coordinates } from "./types";

export function validCoordinates(coordinates: Coordinates): boolean {
  return Number.isFinite(coordinates.latitude) && coordinates.latitude >= -90 && coordinates.latitude <= 90 &&
    Number.isFinite(coordinates.longitude) && coordinates.longitude >= -180 && coordinates.longitude <= 180;
}

export interface IpLocationPayload {
  success?: boolean;
  error?: boolean | string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  city?: string;
  region?: string;
  country?: string;
  country_name?: string;
}

export function parseIpLocation(data: IpLocationPayload): { coordinates: Coordinates; name: string } {
  const toNumber = (value: unknown): number =>
    typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  const coordinates = { latitude: toNumber(data.latitude), longitude: toNumber(data.longitude) };
  if (!validCoordinates(coordinates)) throw new Error("The provider returned invalid coordinates.");
  if (coordinates.latitude === 0 && coordinates.longitude === 0) throw new Error("The provider returned a placeholder location.");
  const parts = [data.city, data.region, data.country || data.country_name]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .map(part => part.trim());
  return { coordinates, name: parts.join(", ") || "Approximate IP location" };
}
