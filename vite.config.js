import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const rawMcpUrl = (env.VITE_LIVE_MCP_URL || '').trim();
  const mcpToken = (env.VITE_LIVE_MCP_TOKEN || '').trim();

  let proxyConfig;
  if (rawMcpUrl) {
    try {
      const parsed = new URL(rawMcpUrl);
      const baseTarget = parsed.origin;
      const basePath = parsed.pathname.replace(/\/+$/, '') || '';
      const headers = mcpToken
        ? { Authorization: `Bearer ${mcpToken}` }
        : undefined;

      proxyConfig = {
        '/mcp-proxy': {
          target: baseTarget,
          changeOrigin: true,
          secure: true,
          headers,
          rewrite: (reqPath) => reqPath.replace(/^\/mcp-proxy/, basePath || '/'),
        },
        '/billtime-well-known': {
          target: baseTarget,
          changeOrigin: true,
          secure: true,
          rewrite: (reqPath) => reqPath.replace(/^\/billtime-well-known/, '/.well-known'),
        },
        '/billtime-oauth': {
          target: baseTarget,
          changeOrigin: true,
          secure: true,
          rewrite: (reqPath) => reqPath.replace(/^\/billtime-oauth/, '/oauth'),
        },
      };
    } catch {
      // Ignore malformed VITE_LIVE_MCP_URL
    }
  }

  return {
    plugins: [react()],
    server: {
      port: 5173,
      host: true,
      ...(proxyConfig ? { proxy: proxyConfig } : {}),
    },
  };
});
