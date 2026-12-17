import { defineConfig } from '@docs-sdk-dev/site/config'

export default defineConfig({
  site: {
    renderer: 'react',
    title: 'Editor SDK',
    theme: { navigationPreset: 'sidebar' },
  },
})
