import { session } from 'editor-sdk'
import { collaborate } from 'editor-sdk/collaboration'

// Keep this instance on the host. Bind a separate tools object to each authenticated channel.
export async function sharedArticle() {
  const editor = session({
    title: { source: 'article', value: 'Spring' },
    summary: { source: 'article', value: 'Early flowers' },
    notes: { source: 'private', value: 'Unpublished' },
  })
  const room = collaborate(editor)
  const author = room.human('Author', ['title', 'summary', 'notes'])
  const assistant = await room.agent('Copy editor', ['title', 'summary'], { writable: ['summary'] })
  return { editor, room, author, assistant }
}
