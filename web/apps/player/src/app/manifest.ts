import { brand } from '@aiyundong/config/brand';
import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  const sizes = [192, 512] as const;
  return {
    id: '/',
    name: brand.zh,
    short_name: brand.zh,
    description: '一个账号，管好全家的运动。',
    lang: 'zh-CN',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#FFFFFF',
    background_color: '#F4F4F4',
    icons: (['any', 'maskable'] as const).flatMap((purpose) =>
      sizes.map((n) => ({
        src: `/icons/${purpose === 'any' ? 'icon' : 'maskable'}-${n}.png`,
        sizes: `${n}x${n}`,
        type: 'image/png',
        purpose,
      })),
    ),
  };
}
