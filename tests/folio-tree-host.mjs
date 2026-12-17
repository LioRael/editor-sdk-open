import { chromium } from 'playwright'
import { serveTree } from '../dist/mcp.js'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
await page.goto('http://localhost:5188/folio/')
await page.waitForSelector('#board .accent')
const call = (name, args) => page.evaluate(([n, a]) => window.request(n, a), [name, args])
const server = await serveTree(async (name, args) => {
  const result = await call(name, args)
  if (name === 'editor_tree')
    writeFileSync(join(folder, 'document.json'), JSON.stringify(result.document))
  if (name === 'editor_propose_tree') {
    writeFileSync(
      join(folder, 'submission.json'),
      JSON.stringify({ operations: args.operations, result }),
    )
    await page.click('#compare')
    await page.screenshot({ path: join(folder, 'preview.png') })
  }
  return result
})
server.onclose = async () => {
  await browser.close()
}
