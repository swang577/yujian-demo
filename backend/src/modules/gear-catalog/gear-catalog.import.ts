import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import {
  gearCategoriesSchema,
  gearProductsSchema,
  gearSpecsSchema,
  shuttlesSchema,
  stringsSchema,
} from '../../contracts/seeds/demo';
import { ApiException } from '../../core/kernel/http/api.exception';
import { BADMINTON_RACKET_SCHEMA, PERMISSIVE_SPEC_SCHEMA, assertSpecObject } from './gear-catalog.schema';

const FENCING_EN: Record<string, string> = {
  jacket: 'Jacket',
  knick: 'Knickers',
  plast: 'Plastron',
  chest: 'Chest protector',
  mask: 'Mask',
  glove: 'Glove',
  weapon: 'Weapon',
  cord: 'Body cord',
  mcord: 'Mask cord',
  lame: 'Lame',
  cuff: 'Cuff',
  shoe: 'Shoe',
  sock: 'Sock',
  bag: 'Bag',
};

export const BADMINTON_CATEGORIES = [
  { code: 'racket', nameZh: '球拍', nameEn: 'Racket', family: 'racket', sortOrder: 10 },
  { code: 'shuttle', nameZh: '羽毛球', nameEn: 'Shuttle', family: 'shuttle', sortOrder: 20 },
  { code: 'string', nameZh: '球线', nameEn: 'String', family: 'string', sortOrder: 30 },
  { code: 'shoe', nameZh: '球鞋', nameEn: 'Shoe', family: 'shoe', sortOrder: 40 },
  { code: 'apparel', nameZh: '服装', nameEn: 'Apparel', family: 'cloth', sortOrder: 50 },
  { code: 'accessory', nameZh: '配件', nameEn: 'Accessory', family: 'acc', sortOrder: 60 },
] as const;

const BRAND_SLUGS: Record<string, string> = {
  李宁: 'li-ning',
};

const BALANCE: Record<string, 'head_heavy' | 'slightly_head_heavy' | 'even' | 'head_light'> = {
  头重: 'head_heavy',
  略头重: 'slightly_head_heavy',
  均衡: 'even',
  头轻: 'head_light',
};

const STIFFNESS: Record<string, 'stiff' | 'medium' | 'flexible'> = {
  硬: 'stiff',
  中: 'medium',
  软: 'flexible',
};

const STYLE: Record<string, 'attack' | 'all_round' | 'control' | 'speed'> = {
  进攻: 'attack',
  速度: 'speed',
  均衡偏攻: 'all_round',
  均衡控制: 'control',
  均衡: 'all_round',
  入门: 'all_round',
  入门进阶: 'all_round',
};

const LEVEL: Record<string, number> = {
  入门: 1,
  '入门-中级': 2,
  '入门–中级': 2,
  中级: 3,
  中高级: 4,
  高级: 5,
};

const GRAMS: Record<string, [number, number]> = {
  '2U': [90, 94],
  '3U': [85, 89],
  '4U': [80, 84],
  '5U': [75, 79],
  '6U': [70, 74],
};

const BALANCE_POINT: Record<string, number> = {
  head_heavy: 295,
  slightly_head_heavy: 290,
  even: 285,
  head_light: 280,
};

const SEED_DEFAULT_FIELDS = new Set(['weightGramsMin', 'weightGramsMax', 'balancePointMm', 'frameMaterial']);

export interface DemoCounts {
  brands: number;
  categories: number;
  schemas: number;
  products: number;
  variants: number;
  specValues: number;
}

export interface RacketSeed {
  weightClass: string;
  balance: string;
  shaft: string;
  maxTensionLbs: number;
  style: string;
  level: string;
}

export interface SeedProduct {
  id: string;
  sport: string;
  category: string;
  brand: string;
  name: string;
  priceCny: number;
  summary: string;
}

export function slugifyBrand(name: string): string {
  const known = BRAND_SLUGS[name];
  if (known) return known;
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
  return slug;
}

export function categoryCodeForProduct(product: Pick<SeedProduct, 'id' | 'sport' | 'category'>, shuttleIds: ReadonlySet<string>, stringIds: ReadonlySet<string>): string | null {
  if (product.sport === 'general') return null;
  if (product.sport === 'fencing') return product.category;
  if (shuttleIds.has(product.id)) return 'shuttle';
  if (stringIds.has(product.id)) return 'string';
  if (product.category === '鞋') return 'shoe';
  if (product.category === '服装') return 'apparel';
  if (product.category === '护具' || product.category === '配件') return 'accessory';
  if (product.category === '器材') return 'racket';
  return null;
}

export function toRacketSpec(seed: RacketSeed): Record<string, unknown> {
  const balance = BALANCE[seed.balance];
  const shaftStiffness = STIFFNESS[seed.shaft];
  const playStyle = STYLE[seed.style];
  const recommendedLevel = LEVEL[seed.level];
  const grams = GRAMS[seed.weightClass];
  if (!balance || !shaftStiffness || !playStyle || !recommendedLevel || !grams) {
    throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
  }
  return {
    weightClass: seed.weightClass,
    weightGramsMin: grams[0],
    weightGramsMax: grams[1],
    balance,
    balancePointMm: BALANCE_POINT[balance],
    shaftStiffness,
    maxTensionLbs: seed.maxTensionLbs,
    playStyle,
    recommendedLevel,
    frameMaterial: 'carbon',
  };
}

export async function importDemoCatalog(client: PoolClient, root = process.cwd()): Promise<{ counts: DemoCounts; publishedProductIds: string[] }> {
  const directory = join(root, 'db', 'seeds', 'demo');
  const categories = gearCategoriesSchema.parse(readJson(join(directory, 'gear-categories.json')));
  const products = gearProductsSchema.parse(readJson(join(directory, 'gear-products.json')));
  const specs = gearSpecsSchema.parse(readJson(join(directory, 'gear-specs.json')));
  const shuttles = shuttlesSchema.parse(readJson(join(directory, 'shuttles.json')));
  const strings = stringsSchema.parse(readJson(join(directory, 'strings.json')));
  const shuttleIds = new Set(shuttles.map((row) => row.id));
  const stringIds = new Set(strings.map((row) => row.id));
  const shuttleGrade = new Map(shuttles.map((row) => [row.id, row.grade]));
  const publishedProductIds: string[] = [];

  let sort = 0;
  for (const category of categories) {
    if (category.sport !== 'fencing') continue;
    sort += 1;
    await upsertCategory(client, {
      sportId: 'fencing',
      code: category.id,
      nameZh: category.name,
      nameEn: FENCING_EN[category.id] ?? category.name,
      family: category.group,
      sortOrder: sort,
    });
  }
  for (const category of BADMINTON_CATEGORIES) {
    await upsertCategory(client, { sportId: 'badminton', ...category });
  }
  await publishCategorySchemas(client);

  const brandNames = new Set<string>();
  for (const product of products) {
    if (product.sport === 'general') continue;
    brandNames.add(product.brand);
  }
  for (const name of brandNames) {
    const slug = slugifyBrand(name);
    await client.query(
      `INSERT INTO mod_gear_catalog.brand (id, slug, name_zh, name_en)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (slug) DO UPDATE SET name_zh = EXCLUDED.name_zh, name_en = EXCLUDED.name_en`,
      [randomUUID(), slug, name],
    );
  }

  const racketById = new Map(specs.products.filter((row) => row.sport === 'badminton').map((row) => [row.productId, row]));
  const fencingById = new Map(specs.products.filter((row) => row.sport === 'fencing').map((row) => [row.productId, row]));

  for (const product of products) {
    const code = categoryCodeForProduct(product, shuttleIds, stringIds);
    if (!code || (product.sport !== 'fencing' && product.sport !== 'badminton')) continue;
    const brand = await client.query<{ id: string }>(`SELECT id FROM mod_gear_catalog.brand WHERE slug = $1`, [slugifyBrand(product.brand)]);
    const category = await client.query<{ id: string }>(
      `SELECT id FROM mod_gear_catalog.category WHERE sport_id = $1 AND code = $2`,
      [product.sport, code],
    );
    const brandId = brand.rows[0]?.id;
    const categoryId = category.rows[0]?.id;
    if (!brandId || !categoryId) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO mod_gear_catalog.product
        (id, sport_id, category_id, brand_id, slug, name_zh, name_en, summary_zh, summary_en, status, published_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $7, 'published', now())
       ON CONFLICT (slug) DO NOTHING
       RETURNING id`,
      [randomUUID(), product.sport, categoryId, brandId, product.id, product.name, product.summary],
    );
    const existing = inserted.rows[0]
      ? inserted.rows[0]
      : (
          await client.query<{ id: string }>(`SELECT id FROM mod_gear_catalog.product WHERE slug = $1`, [product.id])
        ).rows[0];
    if (!existing) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
    if (!inserted.rows[0]) {
      await client.query(
        `UPDATE mod_gear_catalog.product
         SET name_zh = $2, name_en = $2, summary_zh = $3, summary_en = $3, brand_id = $4, category_id = $5, updated_at = now()
         WHERE id = $1`,
        [existing.id, product.name, product.summary, brandId, categoryId],
      );
    } else {
      publishedProductIds.push(existing.id);
    }
    const variantId = randomUUID();
    const variant = await client.query<{ id: string }>(
      `INSERT INTO mod_gear_catalog.product_variant (id, product_id, sku, handedness, msrp_fen)
       VALUES ($1, $2, $3, 'na', $4)
       ON CONFLICT (sku) DO UPDATE SET msrp_fen = EXCLUDED.msrp_fen
       RETURNING id`,
      [variantId, existing.id, product.id, product.priceCny * 100],
    );
    await client.query(`UPDATE mod_gear_catalog.product SET default_variant_id = $2 WHERE id = $1 AND default_variant_id IS NULL`, [
      existing.id,
      variant.rows[0]?.id,
    ]);
    const schema = await client.query<{ version: number }>(
      `SELECT version FROM mod_gear_catalog.category_spec_schema
       WHERE category_id = $1 AND review_status = 'published'
       ORDER BY version DESC LIMIT 1`,
      [categoryId],
    );
    await writeImportedSpecs(
      client,
      existing.id,
      schema.rows[0]?.version ?? 1,
      code,
      racketById.get(product.id),
      fencingById.get(product.id),
      shuttleGrade.get(product.id),
    );
    await client.query(`SELECT mod_gear_catalog.refresh_search_doc($1)`, [existing.id]);
  }

  return { counts: await countRows(client), publishedProductIds };
}

async function publishCategorySchemas(client: PoolClient): Promise<void> {
  const rows = await client.query<{ id: string; sport_id: string; code: string }>(
    `SELECT id, sport_id, code FROM mod_gear_catalog.category`,
  );
  for (const row of rows.rows) {
    const schema = row.sport_id === 'badminton' && row.code === 'racket' ? BADMINTON_RACKET_SCHEMA : PERMISSIVE_SPEC_SCHEMA;
    await client.query(
      `INSERT INTO mod_gear_catalog.category_spec_schema
        (id, category_id, version, json_schema, review_status, published_at, created_by)
       VALUES ($1, $2, 1, $3::jsonb, 'published', now(), 'demo')
       ON CONFLICT (category_id, version) DO NOTHING`,
      [randomUUID(), row.id, JSON.stringify(schema)],
    );
  }
}

async function writeImportedSpecs(
  client: PoolClient,
  productId: string,
  schemaVersion: number,
  code: string,
  racket: RacketSeed | undefined,
  fencing:
    | {
        weapons: string[];
        protectionLevelN: number | null;
        handed: boolean;
        spec: string;
      }
    | undefined,
  grade: string | undefined,
): Promise<void> {
  const values: { key: string; value: unknown; displayZh: string | null; source: 'brand_sheet' | 'expert' | 'seed_default' }[] = [];
  if (code === 'racket' && racket) {
    const spec = toRacketSpec(racket);
    assertSpecObject(BADMINTON_RACKET_SCHEMA, spec);
    for (const [key, value] of Object.entries(spec)) {
      values.push({
        key,
        value,
        displayZh: typeof value === 'string' ? value : String(value),
        source: SEED_DEFAULT_FIELDS.has(key) ? 'seed_default' : 'brand_sheet',
      });
    }
  } else if (fencing) {
    values.push({ key: 'weapons', value: fencing.weapons, displayZh: fencing.weapons.join('/'), source: 'brand_sheet' });
    if (fencing.protectionLevelN !== null) {
      values.push({
        key: 'protection_n',
        value: fencing.protectionLevelN,
        displayZh: `${fencing.protectionLevelN}N`,
        source: 'brand_sheet',
      });
    }
    values.push({ key: 'handed', value: fencing.handed, displayZh: fencing.handed ? '左右手版' : null, source: 'brand_sheet' });
    values.push({ key: 'spec', value: fencing.spec, displayZh: fencing.spec, source: 'expert' });
  } else if (grade) {
    values.push({ key: 'grade', value: grade, displayZh: grade, source: 'brand_sheet' });
  }
  for (const value of values) {
    await client.query(
      `INSERT INTO mod_gear_catalog.product_spec_value
        (id, product_id, schema_version, field_key, value_json, display_zh, source, review_status)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'published')
       ON CONFLICT (product_id, field_key, schema_version) DO UPDATE
       SET value_json = EXCLUDED.value_json, display_zh = EXCLUDED.display_zh, source = EXCLUDED.source, updated_at = now()`,
      [randomUUID(), productId, schemaVersion, value.key, JSON.stringify(value.value), value.displayZh, value.source],
    );
  }
}

async function upsertCategory(
  client: PoolClient,
  input: { sportId: string; code: string; nameZh: string; nameEn: string; family: string | null; sortOrder: number },
): Promise<void> {
  await client.query(
    `INSERT INTO mod_gear_catalog.category (id, sport_id, code, name_zh, name_en, family, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (sport_id, code) DO UPDATE
     SET name_zh = EXCLUDED.name_zh, name_en = EXCLUDED.name_en, family = EXCLUDED.family, sort_order = EXCLUDED.sort_order`,
    [randomUUID(), input.sportId, input.code, input.nameZh, input.nameEn, input.family, input.sortOrder],
  );
}

async function countRows(client: PoolClient): Promise<DemoCounts> {
  const rows = await client.query<{
    brands: number;
    categories: number;
    schemas: number;
    products: number;
    variants: number;
    spec_values: number;
  }>(
    `SELECT
       (SELECT count(*)::int FROM mod_gear_catalog.brand) AS brands,
       (SELECT count(*)::int FROM mod_gear_catalog.category) AS categories,
       (SELECT count(*)::int FROM mod_gear_catalog.category_spec_schema) AS schemas,
       (SELECT count(*)::int FROM mod_gear_catalog.product) AS products,
       (SELECT count(*)::int FROM mod_gear_catalog.product_variant) AS variants,
       (SELECT count(*)::int FROM mod_gear_catalog.product_spec_value) AS spec_values`,
  );
  const row = rows.rows[0];
  return {
    brands: row?.brands ?? 0,
    categories: row?.categories ?? 0,
    schemas: row?.schemas ?? 0,
    products: row?.products ?? 0,
    variants: row?.variants ?? 0,
    specValues: row?.spec_values ?? 0,
  };
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}
