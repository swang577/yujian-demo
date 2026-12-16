import { NotImplementedError } from '../../ports/not-implemented.error';
import type { CourierProvider, CourierShipment, CourierStatus } from '../../ports/courier';
import type { MapsClient } from '../../ports/maps-client';
import type { SecretsProvider } from '../../ports/secrets-provider';

export class AmapClient implements MapsClient {
  async geocode(_input: { address: string }): Promise<{ lat: number; lng: number } | null> {
    throw new NotImplementedError('Amap');
  }
}

export class AliyunSecretsProvider implements SecretsProvider {
  async get(_name: string): Promise<string | undefined> {
    throw new NotImplementedError('Aliyun KMS');
  }
}

/** No courier is connected. Production uses this so that nobody is handed a made-up tracking number. */
export class UnavailableCourierProvider implements CourierProvider {
  readonly available = false;

  async createShipment(): Promise<CourierShipment> {
    throw new NotImplementedError('Courier');
  }

  async track(): Promise<{ status: CourierStatus }> {
    throw new NotImplementedError('Courier');
  }
}
