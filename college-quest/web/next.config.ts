import type { NextConfig } from 'next';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

// Корневой .env — единый источник настроек для API и веб-части.
const rootEnv = path.resolve(process.cwd(), '../.env');
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

const apiInternalUrl = (process.env.API_INTERNAL_URL || 'http://127.0.0.1:4000').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${apiInternalUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
