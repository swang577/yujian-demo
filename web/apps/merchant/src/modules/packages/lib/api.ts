import { bff } from '@/lib/bff-client';

export type PackageProduct = {
  id: string;
  name: string;
  sessionCount: number;
  priceFen: number;
  validityDays: number;
  applicableTemplateIds: string[] | null;
  applicableLessonTypes: string[] | null;
  sportId: string;
  status: string;
};
export type ProductBody = Omit<PackageProduct, 'id' | 'status'>;

export const packagesApi = {
  createProduct: (body: ProductBody, key: string) => bff<PackageProduct>('POST', 'packages/products', { body, idempotencyKey: key }),
};
