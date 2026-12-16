export interface CourierContact {
  name: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  detail: string;
}

export interface CourierShipmentInput {
  /** Our reference. Asking again with the same one returns the same shipment. */
  shipmentNo: string;
  sender: CourierContact;
  recipient: CourierContact;
  parcels: number;
}

export interface CourierShipment {
  carrier: string;
  trackingNo: string;
}

export type CourierStatus = 'created' | 'in_transit' | 'delivered';

export interface CourierProvider {
  /** False when no courier is connected: delivery is then refused before anybody pays for it. */
  readonly available?: boolean;
  createShipment(input: CourierShipmentInput): Promise<CourierShipment>;
  track(trackingNo: string): Promise<{ status: CourierStatus }>;
}
