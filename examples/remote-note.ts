import { session } from 'editor-sdk'
import { autosave } from 'editor-sdk/storage'

function version(response: Response) {
  const tag = response.headers.get('etag')
  if (!tag || !/^"[^"]*"$/.test(tag)) throw Error('Expected a strong ETag')
  return tag
}

/** The endpoint stores the unchanged text and enforces If-Match atomically. */
export async function openNote(url: string) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error('Load failed: ' + response.status)
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const value = decoder.decode(await response.arrayBuffer())
  const editor = session({ body: { source: 'note', value } })
  const saves = autosave(editor, {
    version: version(response),
    capture: () => String(editor.read('body')),
    async write(text, expected) {
      if (decoder.decode(new TextEncoder().encode(text)) !== text) throw Error('Invalid Unicode')
      const result = await fetch(url, {
        method: 'PUT',
        signal: AbortSignal.timeout(15000),
        headers: { 'If-Match': expected, 'Content-Type': 'text/plain; charset=utf-8' },
        body: text,
      })
      if (result.status === 412) return false
      if (result.status !== 200 && result.status !== 204) throw Error('Save failed: ' + result.status)
      return version(result)
    },
  })
  return { editor, saves }
}
