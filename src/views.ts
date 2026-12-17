import type { Session, Value } from './session.js'

export type Content = Value | null | readonly Content[] | { readonly [key: string]: Content }
export type View = Readonly<{
  name: string
  description: string
  mediaType: string
  targets: readonly string[]
  read: (editor: Session) => Content
}>
export type ViewRef = Readonly<{ name: string; version: number }>

/** One pure representation shared by the host and scoped tools. */
export function view<const K extends string, T extends Content>(
  spec: { name: string; description: string; mediaType: string; targets: readonly K[] },
  render: (read: (id: K) => Value) => T,
) {
  const { name, description, mediaType } = spec
  const allowed = new Set(spec.targets)
  if (!name || !mediaType || !allowed.size) throw Error('Invalid view')
  return Object.freeze({
    name,
    description,
    mediaType,
    targets: Object.freeze([...allowed]),
    read(editor: Session) {
      return render((id) => {
        if (!allowed.has(id)) throw Error('Undeclared target: ' + id)
        return editor.read(id)
      })
    },
  })
}
