import { connect } from 'editor-sdk/agent'
import { federate, sourceText } from 'editor-sdk/engines'
import { textFile } from 'editor-sdk/node'

// This example expects one explicit --ink declaration in a trusted UTF-8 fixture.
export function openStylesheet(path: string) {
  const file = textFile(path)
  const matches = [...file.text.matchAll(/--ink:\s*(#[a-f0-9]{6});/gi)]
  if (matches.length !== 1) throw Error('Expected one ink declaration')
  const [match] = matches
  const start = match.index! + match[0].indexOf('#')
  const css = sourceText(path, file.text, { ink: [start, start + 7] })
  const editor = federate(
    { css },
    {
      check(read) {
        if (!/^#[a-f0-9]{6}$/i.test(String(read('css.ink')))) throw Error('Invalid ink')
      },
      persist({ css }) {
        if (!css) throw Error('Missing stylesheet')
        return file.replace(css.before.text, css.after.text)
      },
    },
  )
  const host = connect(editor, 'palette', ['css.ink'])
  return { editor, host }
}
