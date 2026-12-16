import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// the reasoner service (npm run reasoner) listens on 127.0.0.1; the app calls it at /reasoner/…
const reasoner = {
  '/reasoner': {
    target: `http://127.0.0.1:${process.env.REASONER_PORT ?? 8095}`,
    rewrite: (path: string) => path.replace(/^\/reasoner/, ''),
  },
}

export default defineConfig({
  // GitHub Pages serves the app from /<repo>/ (see .github/workflows/pages.yml); locally it's at /
  base: process.env.PAGES_BASE ?? '/',
  plugins: [react()],
  server: { proxy: reasoner },
  preview: { proxy: reasoner },
  build: {
    // the layout engine (elkjs, ~1.4 MB) is its own chunk, loaded only when the user first auto-organizes;
    // the app itself is about 520 kB (160 kB gzipped) and the OWL importer a separate 87 kB chunk
    chunkSizeWarningLimit: 1500,
  },
})
