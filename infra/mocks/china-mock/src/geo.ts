import { createHash } from "node:crypto";

export type Point = {
  latitude: number;
  longitude: number;
};

const SHANGHAI_LATITUDE = 31.230416;
const SHANGHAI_LONGITUDE = 121.473701;

export function geocodeAddress(address: string): Point {
  const hash = createHash("sha256").update(address).digest();
  const latitudeJitter = (hash.readUInt32BE(0) / 0xffffffff - 0.5) * 0.1;
  const longitudeJitter = (hash.readUInt32BE(4) / 0xffffffff - 0.5) * 0.1;
  return {
    latitude: Number((SHANGHAI_LATITUDE + latitudeJitter).toFixed(6)),
    longitude: Number((SHANGHAI_LONGITUDE + longitudeJitter).toFixed(6)),
  };
}

export function parsePoint(value: string): Point | undefined {
  const parts = value.split(",");
  if (parts.length !== 2) {
    return undefined;
  }
  const latitude = Number(parts[0]);
  const longitude = Number(parts[1]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return undefined;
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return undefined;
  }
  return { latitude, longitude };
}

export function distanceMeters(origin: Point, destination: Point): number {
  const earthRadius = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = toRadians(destination.latitude - origin.latitude);
  const longitudeDelta = toRadians(destination.longitude - origin.longitude);
  const originLatitude = toRadians(origin.latitude);
  const destinationLatitude = toRadians(destination.latitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(originLatitude) * Math.cos(destinationLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return Math.round(2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(haversine))));
}
