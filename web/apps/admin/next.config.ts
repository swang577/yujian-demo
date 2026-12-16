import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  devIndicators: false,
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@aiyundong/ui', '@aiyundong/module-sdk', '@aiyundong/api-client'],
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
