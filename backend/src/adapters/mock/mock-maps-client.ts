import type { GeocodeResult, MapsClient } from '../../ports/maps-client';
import { isRecord, joinUrl } from '../http';

export class MockMapsClient implements MapsClient {
  constructor(private readonly baseUrl: string) {}

  async geocode(input: { address: string }): Promise<GeocodeResult | null> {
    const url = new URL(joinUrl(this.baseUrl, '/maps/geocode'));
    url.searchParams.set('address', input.address);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
    const body: unknown = await response.json();
    if (!isRecord(body) || !isRecord(body.location)) return null;
    const { latitude, longitude, placeId } = body.location;
    if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
    if (typeof placeId === 'string' && placeId.length > 0) return { lat: latitude, lng: longitude, placeId };
    return { lat: latitude, lng: longitude };
  }
}
