import { createHash } from 'node:crypto';
import type { CourierProvider, CourierShipment, CourierShipmentInput, CourierStatus } from '../../ports/courier';

/** Stands in for SF Express. The tracking number follows from the reference, so a repeat is the same shipment. */
export class MockCourierProvider implements CourierProvider {
  async createShipment(input: CourierShipmentInput): Promise<CourierShipment> {
    const digest = createHash('sha256').update(input.shipmentNo).digest('hex');
    return { carrier: 'mock-express', trackingNo: `MK${digest.slice(0, 14).toUpperCase()}` };
  }

  async track(): Promise<{ status: CourierStatus }> {
    return { status: 'in_transit' };
  }
}
