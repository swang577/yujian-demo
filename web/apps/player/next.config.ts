import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  devIndicators: false,
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@aiyundong/module-sdk', '@aiyundong/api-client', '@aiyundong/config'],
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
