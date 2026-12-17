import { sourceText } from 'editor-sdk/engines'
import { artifact, openHistory } from 'editor-sdk/history'

// A deliberately narrow fixture. Use a parser for arbitrary HTML and CSS.
function bind(path: string, text: string, marker: string, end: string, id: string) {
  return artifact(
    text,
    (source) => {
      const offset = source.indexOf(marker)
      const start = offset + marker.length
      const stop = source.indexOf(end, start)
      if (offset < 0 || stop < 0 || source.lastIndexOf(marker) !== offset)
        throw Error('Invalid source: ' + path)
      return sourceText(path, source, { [id]: [start, stop] })
    },
    (state) => state.text,
  )
}

type Page = { html: string; css: string; history?: string }

export function openPage(page: Page, save: (next: Page) => boolean) {
  return openHistory(
    {
      html: bind('page.html', page.html, '<title>', '</title>', 'title'),
      css: bind('theme.css', page.css, '--ink: ', ';', 'ink'),
    },
    {
      key: 'page/v1',
      history: page.history,
      limit: 50,
      check(read) {
        if (!/^#[0-9a-f]{6}$/i.test(String(read('css.ink')))) throw Error('Invalid ink')
        if (!/^[^<&>]+$/.test(String(read('html.title')))) throw Error('Invalid title')
      },
      save({ after, history }) {
        return save({ html: after.html, css: after.css, history })
      },
    },
  )
}
