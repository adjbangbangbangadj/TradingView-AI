import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  reactStrictMode: true,
  agentRules: false,
  // Required for Tauri v2 local Node sidecar hosting (/api/chat, /api/market/stream, /api/mcp/*).
  // NEVER use output: 'export'.
  output: 'standalone',
  outputFileTracingRoot: projectRoot,
  serverExternalPackages: ['undici'],
  outputFileTracingIncludes: {
    '/api/market/*': ['./scripts/mt5_quotes.py'],
    '/api/market/stream': ['./node_modules/undici/**/*'],
  },
  outputFileTracingExcludes: {
    '*': [
      'src-tauri/**',
      '.git/**',
      '.github/**',
      'scripts/**',
      'docs/**',
      '.next/cache/**',
      '**/*.pdb',
      '**/*.exe',
      '**/node_modules/@tauri-apps/**',
      '**/node_modules/vitest/**',
      '**/node_modules/typescript/**',
    ],
  },
  experimental: {
    turbopackPluginRuntimeStrategy: 'forceWorkerThreads',
    agentUpgrade: false,
  },
};

export default nextConfig;
