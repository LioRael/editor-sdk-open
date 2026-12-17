import solid from '@solidjs/vite-plugin'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
export default defineConfig({
  publicDir: 'docs/dist/public',
  plugins: [
    {
      name: 'docs-directory-index',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url)
            req.url = req.url.replace(
              /^(\/docs(?:\/[a-z-]+)*\/)(?=\?|$)/,
              '$1index.html',
            )
          next()
        })
      },
    },
    solid({ exclude: /\/studio\// }),
  ],
  optimizeDeps: { exclude: ['@ui-sdk/core'] },
  resolve: {
    alias: [
      {
        find: /^editor-sdk\/tools$/,
        replacement: fileURLToPath(new URL('./src/tools.ts', import.meta.url)),
      },
      {
        find: /^editor-sdk\/engines$/,
        replacement: fileURLToPath(
          new URL('./src/engines.ts', import.meta.url),
        ),
      },
      {
        find: /^editor-sdk\/motion$/,
        replacement: fileURLToPath(new URL('./src/motion.ts', import.meta.url)),
      },
      {
        find: /^editor-sdk$/,
        replacement: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
      },
      {
        find: /^editor-sdk\/agent$/,
        replacement: fileURLToPath(new URL('./src/agent.ts', import.meta.url)),
      },
    ],
  },
  build: {
    outDir: 'site',
    rolldownOptions: { input: ['index.html', 'folio/index.html'] },
  },
})
