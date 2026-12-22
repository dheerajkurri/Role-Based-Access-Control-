import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Django accepts logins only from addresses it knows. When the page itself was opened with
// this computer's IP address, the request comes from our own page, so pass it on as
// localhost. Requests from any other website keep their own origin and are refused.
function sameSiteOrigin(proxy) {
  proxy.on('proxyReq', (proxyReq, req) => {
    if (req.headers.origin && req.headers.origin === `http://${req.headers.host}`) {
      proxyReq.setHeader('origin', 'http://localhost:5173')
    }
  })
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,        // open with localhost and with this computer's IP address
    port: 5173,
    strictPort: true,  // never move to another port without telling
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        xfwd: true, // tell Django the visitor's real IP address
        configure: sameSiteOrigin,
      },
    },
  },
})
