import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  agentRules: false,
  experimental: {
    turbopackPluginRuntimeStrategy: 'forceWorkerThreads',
    agentUpgrade: false,
  },
};

export default nextConfig;
