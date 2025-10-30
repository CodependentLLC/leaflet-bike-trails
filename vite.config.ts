import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'


export default defineConfig({
plugins: [react()],
// For GitHub Pages, set your repo name here, e.g. base: '/leaflet-bike-trails/'
base: '/leaflet-bike-trails/',
// base: '/',
})