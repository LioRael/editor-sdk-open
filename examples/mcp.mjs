import { assign, expose } from 'editor-sdk/agent'
import { serve as serveHost } from 'editor-sdk/mcp'

// Works with the existing CSS editor in stylesheet.ts. Only the trusted UI gets the review.
export async function servePalette(editor, requestReview, transport) {
  const ink = assign('recolor', 'Change the ink color', {
    color: { to: 'css.ink', value: '#123456' },
  })
  const host = expose(editor, 'designer', [ink])
  return { host, server: await serveHost(host, requestReview, transport) }
}

// Compatibility for callers that already queue proposals by key.
export { serveTools as serve } from 'editor-sdk/mcp'
