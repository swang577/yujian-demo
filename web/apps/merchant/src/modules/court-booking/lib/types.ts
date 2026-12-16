export type PricingConfig = {
  baseFen: number;
  peak: number;
  promo: number;
  promoStart: string; // HH:mm
  promoEnd: string; // HH:mm
};

export type PricingBody = {
  basePriceFenPerHour: number;
  peakMultiplier: number;
  weekdayPromoMultiplier: number;
  weekdayPromoStartLocal: string;
  weekdayPromoEndLocal: string;
};

export type GridSlot = {
  id: string;
  startAt: string;
  endAt: string;
  status: string;
  displayLocal: { date: string; start: string; end: string };
  priceFen: number | null;
};
export type GridResource = { id: string; name: string; displayIndex: number; slots: GridSlot[] };
export type GridDto = { timezone: string; locationId: string; date: string; resources: GridResource[] };

export type LocationDto = {
  id: string;
  name: string;
  addressLine: string;
  districtCode: string | null;
  cityCode: string | null;
  provinceCode: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  amapPlaceId: string | null;
  isPrimary: boolean;
};

export const DEFAULT_PRICING = { peak: '1.5', promo: '0.8', promoStart: '09:00', promoEnd: '17:00' } as const;
