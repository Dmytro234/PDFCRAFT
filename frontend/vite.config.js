import path from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  // Ports live in the project-root .env (FRONTEND_PORT, PDFCRAFT_PORT)
  const env = loadEnv(mode, path.resolve(__dirname, '..'), '')
  const frontendPort = Number(env.FRONTEND_PORT) || 3010
  const backendPort  = Number(env.PDFCRAFT_PORT) || 5010
  // PUBLIC_HOST: the IP both servers listen on (empty -> all interfaces)
  const host = (env.PUBLIC_HOST || '').trim() || '0.0.0.0'
  const backendHost = host === '0.0.0.0' ? '127.0.0.1' : host

  return {
    plugins: [react()],
    server: {
      host,
      port: frontendPort,
      strictPort: true,
      allowedHosts: true,
      proxy: {
        '/api': {
          // 127.0.0.1, not localhost: on Windows, "localhost" resolves to the
          // IPv6 loopback (::1) first; since the Flask dev server only binds
          // IPv4, every proxied request paid a ~2s fallback delay before
          // retrying on IPv4. 127.0.0.1 skips that resolution step entirely.
          target: `http://${backendHost}:${backendPort}`,
          changeOrigin: true,
        },
      },
    },
  }
})
