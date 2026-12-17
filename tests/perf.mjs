import { chromium } from 'playwright'
import { writeFileSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { session } from 'editor-sdk'
import os from 'node:os'
const browser = await chromium.launch({ channel: 'chrome' })
const p = await browser.newPage({ viewport: { width: 1300, height: 850 } })
const url = process.env.URL || 'http://localhost:5188'
const result = {
  os: os.release(),
  cpu: os.cpus()[0].model,
  browser: browser.version(),
  node: process.version,
  sessionModuleGzip: gzipSync(readFileSync('dist/session.js')).length,
}
function stats(arr) {
  arr.sort((a, b) => a - b)
  return {
    n: arr.length,
    median: arr[Math.floor(arr.length * 0.5)],
    p95: arr[Math.floor(arr.length * 0.95)],
  }
}
await p.goto(url + '/?test')
await p.getByLabel('Play', { exact: true }).click()
const frames = await p.evaluate(async () => {
  const times = []
  for (let i = 0; i < 130; i++) times.push(await new Promise(requestAnimationFrame))
  return times.slice(10).map((t, i) => t - times[i + 9])
})
result.playbackFrameMs = stats(frames)
await p.getByLabel('Pause', { exact: true }).click()
await p.getByText('Text', { exact: true }).click()
const editor = p.locator('.ProseMirror')
await editor.click()
await p.keyboard.press('Meta+a')
await p.keyboard.insertText('word '.repeat(20000))
await p.waitForTimeout(600)
result.characters = await editor.evaluate((el) => el.innerText.length)
await p.evaluate(() => {
  window.samples = []
  document.addEventListener(
    'beforeinput',
    () => {
      const start = performance.now()
      requestAnimationFrame(() =>
        requestAnimationFrame(() => window.samples.push(performance.now() - start)),
      )
    },
    true,
  )
})
for (const busy of [false, true]) {
  await p.evaluate((busy) => {
    window.samples = []
    if (busy)
      window.load = setInterval(() => {
        for (let i = 0; i < 50; i++) window.editor.preview([window.editor.edit('Offset', i)])
      }, 16)
  }, busy)
  for (let i = 0; i < 60; i++) {
    await p.keyboard.type('a')
    await p.waitForTimeout(42)
  }
  await p.waitForTimeout(120)
  result[busy ? 'textWithPreviewMs' : 'textMs'] = stats(
    await p.evaluate(() => {
      clearInterval(window.load)
      return window.samples
    }),
  )
}
await browser.close()
for (const kind of ['node', 'rect']) {
  const data = Object.fromEntries(
    Array.from({ length: 10000 }, (_, i) => [kind + i, { source: kind, value: i }]),
  )
  const s = session(data),
    native = new Map(Object.entries(data).map(([id, f]) => [id, f.value]))
  const run = (sdk, j) => {
    const start = performance.now()
    for (let i = 0; i < 1000; i++) {
      const id = kind + ((i * 7919) % 10000)
      if (sdk) s.commit([s.edit(id, i + j)])
      else native.set(id, i + j)
    }
    return performance.now() - start
  }
  const a = [],
    b = []
  for (let i = 0; i < 24; i++) {
    if (i % 2) {
      a.push(run(false, i))
      b.push(run(true, i))
    } else {
      b.push(run(true, i))
      a.push(run(false, i))
    }
  }
  result[kind + '1000writesMs'] = { mapOnly: stats(a.slice(4)), withHistory: stats(b.slice(4)) }
}
console.log(result)
writeFileSync('evidence/perf.json', JSON.stringify(result, null, 2))
