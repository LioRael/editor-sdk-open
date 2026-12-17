import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const doc = page.locator('.ProseMirror')
  const choose = page.getByLabel('Document', { exact: true })
  const waitText = (text) =>
    page.waitForFunction((text) => document.querySelector('.ProseMirror')?.textContent === text, text)
  await page.goto((process.env.URL || 'http://localhost:5188') + '/?test')
  await click('Text')
  await click('New document')
  await waitText('')
  const id = await choose.inputValue()
  assert.match(id, /^Draft\./)
  await doc.click()
  await page.keyboard.insertText('开幕通知')
  await page.reload()
  await waitText('开幕通知')
  assert.equal(await choose.inputValue(), id)
  await doc.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('请走花园门。')
  await click('Connect writing tools')
  await page.waitForFunction(() => window.textTools)
  assert.deepEqual(await page.evaluate(() => window.textTools.discover()), [id])
  await assert.rejects(
    page.evaluate(() => window.textTools.inspect('Brief')),
    /Access denied/,
  )
  await page.evaluate((id) => {
    const tools = window.textTools
    window.oldTools = tools
    tools.propose([
      { id, version: tools.inspect(id).version, value: '# 开幕通知\n\n西门关闭，请走花园门。' },
    ])
  }, id)
  await waitText('开幕通知请走花园门。')
  await click('Accept')
  await waitText('开幕通知西门关闭，请走花园门。')
  await click('Undo')
  await waitText('开幕通知请走花园门。')
  await click('Redo')
  await waitText('开幕通知西门关闭，请走花园门。')
  await click('Use current text')
  await page.getByLabel('Suggested Markdown').fill('Unapproved')
  await click('Propose edit')
  await doc.click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.insertText('作者定稿')
  assert(await page.getByRole('button', { name: 'Accept' }).isDisabled())
  await click('Take over')
  await assert.rejects(
    page.evaluate((id) => window.oldTools.inspect(id), id),
    /Access denied/,
  )
  await assert.rejects(
    page.evaluate((id) => window.oldTools.propose([{ id, version: 0, value: 'Lost' }]), id),
    /Access denied/,
  )
  await click('New document')
  await waitText('')
  await click('Undo')
  await choose.selectOption(id)
  await waitText('作者定稿')
  await click('Connect writing tools')
  await page.waitForFunction(() => window.textTools)
  await page.evaluate(() => {
    window.oldTools = window.textTools
  })
  await choose.selectOption('Brief')
  await assert.rejects(
    page.evaluate((id) => window.oldTools.inspect(id), id),
    /Access denied/,
  )
  assert.match(await doc.textContent(), /Orbit/)
  await choose.selectOption(id)
  await page.reload()
  await waitText('作者定稿')
  assert.equal(await page.evaluate(() => typeof window.textTools), 'undefined')
  await click('Motion')
  await click('Text')
  await waitText('作者定稿')
  const download = page.waitForEvent('download')
  await click('Download Markdown')
  assert.equal(await readFile(await (await download).path(), 'utf8'), '# 作者定稿')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Connect writing tools')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= 390))
  const other = await page.context().newPage()
  await other.goto(page.url())
  await other.locator('.ProseMirror').waitFor()
  await other.getByRole('button', { name: 'New document' }).click()
  const newer = await other.getByLabel('Document', { exact: true }).inputValue()
  assert.notEqual(newer, id)
  await click('New document')
  await page.getByText(/Local save failed/).waitFor()
  await page.reload()
  await choose.selectOption(newer)
  await waitText('')
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await doc.click()
  await page.keyboard.insertText('Unsaved')
  await page.getByText(/Local save failed/).waitFor()
  const backup = page.waitForEvent('download')
  await click('Download Markdown')
  assert.equal(await readFile(await (await backup).path(), 'utf8'), 'Unsaved')
  assert.deepEqual(errors, [])
  console.log(
    'Blank document, immediate reload, scoped review, undo/redo, takeover, switching and recovery passed',
  )
} finally {
  await browser.close()
}
