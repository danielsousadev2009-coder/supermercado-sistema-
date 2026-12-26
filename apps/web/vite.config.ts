import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// A CSP vive como meta no index.html (vale no app empacotado file:// e na
// Vercel, que também manda o header equivalente). Em dev ela é removida:
// o HMR/preamble do Vite usa script inline e websocket local.
// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'csp-relax-in-dev',
      apply: 'serve',
      transformIndexHtml(html) {
        return html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
      },
    },
  ],
})
