import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'
const b = await chromium.launch({ channel: 'chrome' })
const p = await b.newPage()
p.on('pageerror', console.error)
await p.addInitScript(() => {
  window.times = []
  function frame(t) {
    times.push(t)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
})
const results = []
for (const kind of ['graph', 'svg'])
  for (const mode of ['native', 'sdk', 'sdk', 'native']) {
    await p.goto('http://localhost:5188/tests/scale.html?' + kind + '&' + mode)
    let count = 0
    if (kind === 'graph') {
      const n = p.locator('.react-flow__node[data-id="0"]')
      await n.waitFor({ timeout: 8000 })
      await p.waitForTimeout(450)
      count = await p.locator('.react-flow__node').count()
      const box = await n.boundingBox()
      await p.mouse.move(box.x + 10, box.y + 10)
      await p.mouse.down()
      await p.evaluate(() => (times.length = 0))
      await p.mouse.move(box.x + 480, box.y + 230, { steps: 90 })
      await p.mouse.up()
      await p.waitForFunction(() => Number(document.title) > 0)
    } else {
      count = await p.locator('rect').count()
      await p.waitForFunction(() => document.title === 'done')
    }
    const times = await p.evaluate(() => window.times)
    const ms = times
      .slice(6)
      .map((v, i) => v - times[i + 5])
      .sort((a, b) => a - b)
    const row = {
      kind,
      mode,
      count,
      n: ms.length,
      fps: (1000 * ms.length) / ms.reduce((a, b) => a + b),
      p95: ms[Math.floor(ms.length * 0.95)],
    }
    results.push(row)
    console.log(row)
  }
writeFileSync('evidence/scale.json', JSON.stringify(results, null, 2))
await b.close()
