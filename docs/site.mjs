import { buildSite } from '@docs-sdk-dev/site'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

// Keep the installable, single-file guide and the website in sync.
const chapters = [
  ['index', 'Getting started', 'Bind a parameter'],
  ['trees', 'Document trees and review', 'Edit an ordered tree'],
  ['engines', 'Native engines and storage', 'Compose native engines'],
  ['demonstrations', 'Learning from edits', 'Delegate behavior'],
  [
    'intent',
    'Transferring intent',
    'Transfer intent across different structures',
  ],
  [
    'writing',
    'Writing and preferences',
    'Write several fields from one demonstration',
  ],
  ['sessions', 'Sessions and views', 'Replace an editing contract'],
  ['agents', 'Agent tools and MCP', 'Delegate one action'],
  ['studio', 'Studio and motion', 'Write a document in the studio'],
  ['limits', 'Integration limits', 'Other engines'],
]

export async function publish(text) {
  const dir = 'docs/content/pages/docs'
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const offsets = chapters.map(([, , heading]) => {
    const offset = text.indexOf('## ' + heading + '\n')
    if (offset < 0) throw new Error('Missing guide heading: ' + heading)
    return offset
  })
  const anchors = {}
  for (const [i, [slug, title]] of chapters.entries()) {
    const section = text.slice(offsets[i], offsets[i + 1])
    if (!section) throw new Error('Check guide order at ' + title)
    const route = slug === 'index' ? '/docs/' : '/docs/' + slug + '/'
    for (const [, heading] of section.matchAll(/^#{2,3} (.+)$/gm)) {
      anchors[
        heading
          .toLowerCase()
          .replace(/[^\w\s-]/g, '')
          .replace(/\s/g, '-')
      ] = route
    }
    const intro = i
      ? ''
      : text.slice(0, offsets[0]) +
        `
[Open the example workspace](/) · [Try Folio](/folio/index.html)

From the repository root, run \`npm ci\` and \`npm run build\`. Run the JavaScript below in a module inside the repository, where Node resolves the local package. The subscriber prints \`#cb3322\` on commit and \`#2544ee\` on undo.

`
    writeFileSync(
      dir + '/' + slug + '.md',
      '# ' +
        title +
        '\n\n' +
        intro +
        section
          .replace('/#text/Brief', '/index.html#text/Brief')
          .replaceAll('http://localhost:5188/folio/', '/folio/index.html'),
    )
  }
  writeFileSync(
    dir + '/_meta.json',
    JSON.stringify({
      title: 'Editor SDK',
      pages: chapters.map(([slug]) => slug),
    }),
  )
  await buildSite(import.meta.dirname)
  const out = 'docs/dist/public'
  rmSync(out, { recursive: true, force: true })
  cpSync('docs/dist/site', out, { recursive: true, dereference: true })
  // The editor owns the root URL.
  rmSync(out + '/index.html', { force: true })
  writeFileSync(
    out + '/guide.html',
    `<!doctype html><meta charset="utf-8"><title>Editor SDK Guide</title><script>
const routes = ${JSON.stringify(anchors)}
location.replace((routes[location.hash.slice(1)] || '/docs/') + location.search + location.hash)
</script><a href="/docs/">Read the guide</a>`,
  )
}
