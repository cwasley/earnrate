import { defineConfig } from 'vite'

// The card pages' credits script, on its own: it shares no chunk with the
// app, so a card page loads only the engine's arithmetic, a few kilobytes.
// Its name has no hash because the static pages name it, as they do
// pages.css.
export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  build: {
    outDir: '../site-dist',
    emptyOutDir: false,
    rolldownOptions: {
      input: `${import.meta.dirname}/cards/credits.ts`,
      output: { format: 'es', entryFileNames: 'card-credits.js' },
      // The engine's modules only define things, so what the script doesn't
      // use is dropped, schemas and the simulator included.
      treeshake: {
        moduleSideEffects: (id) => id.endsWith('/site/cards/credits.ts'),
      },
    },
  },
})
