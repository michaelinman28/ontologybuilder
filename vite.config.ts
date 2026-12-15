import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    // the layout engine (elkjs, ~1.4 MB) is its own chunk, loaded only when the user first auto-organizes;
    // the app itself stays under 500 kB
    chunkSizeWarningLimit: 1500,
  },
})
