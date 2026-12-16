export interface GeocodeResult {
  lat: number;
  lng: number;
  placeId?: string;
}

export interface MapsClient {
  geocode(input: { address: string }): Promise<GeocodeResult | null>;
}
