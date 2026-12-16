import { createHash } from 'node:crypto';
import type { MapsClient } from '../../ports/maps-client';

export class MemoryMapsClient implements MapsClient {
  async geocode(input: { address: string }): Promise<{ lat: number; lng: number; placeId?: string } | null> {
    const address = input.address.trim();
    if (!address) return null;
    const digest = createHash('sha256').update(address).digest();
    const lat = Math.round((31 + digest[0] / 255) * 1e6) / 1e6;
    const lng = Math.round((121 + digest[1] / 255) * 1e6) / 1e6;
    return { lat, lng, placeId: `mock-${digest.subarray(0, 6).toString('hex')}` };
  }
}
