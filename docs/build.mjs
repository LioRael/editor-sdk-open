import { publish } from './site.mjs'
import { createCompiler } from '@docs-sdk-dev/core'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const text = readFileSync('docs/guide.md', 'utf8')
const revision = createHash('sha256').update(text).digest('hex')
const guide = await createCompiler(async () => ({ text, revision })).page({
  id: 'guide',
  scope: 'editor',
  title: 'Create freely. Edit anything.',
  file: 'docs/guide.md',
  dimensions: { locale: 'en' },
})
const artifacts = guide.sections.flatMap((s) => s.artifacts)
await publish(text)
writeFileSync(
  'docs/dist/public/reference.txt',
  [
    'session',
    'tree',
    'actions',
    'demonstration',
    'inference',
    'spans',
    'rules',
    'views',
    'draft',
    'engines',
    'history',
    'collaboration',
    'storage',
    'node',
    'agent',
    'tools',
    'tree-review',
    'conversation',
    'mcp',
    'intent',
    'binding',
    'writing',
    'text-batch',
    'motion',
  ]
    .map((n) => {
      const entry = [
        'session',
        'tree',
        'actions',
        'demonstration',
        'inference',
        'spans',
        'rules',
        'views',
        'draft',
      ].includes(n)
        ? 'editor-sdk'
        : 'editor-sdk/' +
          (n === 'tree-review' || n === 'conversation'
            ? 'tools'
            : n === 'binding' || n === 'writing' || n === 'text-batch'
              ? 'intent'
              : n)
      const types = readFileSync('dist/' + n + '.d.ts', 'utf8')
      return '// ' + entry + '\n' + types
    })
    .join('\n'),
)
for (const name of [
  'publishing.ts',
  'stylesheet.ts',
  'remote-note.ts',
  'shared.ts',
  'history.ts',
  'report.ts',
  'relocate.ts',
  'mcp.mjs',
  'demonstrate.ts',
  'infer.ts',
  'spans.ts',
  'intent.ts',
  'transfer.ts',
  'writing.ts',
  'briefs.ts',
])
  writeFileSync('docs/dist/public/' + name, readFileSync('examples/' + name))
writeFileSync(
  'docs/dist/public/guide.md',
  artifacts.map((a) => a.markdown).join('\n'),
)
writeFileSync('docs/dist/public/discovery.json', JSON.stringify(guide))
