import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Object form keeps the Host header as localhost, which the API accepts.
    proxy: { '/api': { target: 'http://127.0.0.1:8000' } },
  },
})
