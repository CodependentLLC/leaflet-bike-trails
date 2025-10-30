import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'


// vite.config.ts
export default defineConfig({
  plugins: [react()],
  base: '/leaflet-bike-trails/', // e.g. '/leaflet-bike-trails/'
})
