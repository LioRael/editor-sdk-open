import { assign, expose } from 'editor-sdk/agent'
import { federate, sourceText } from 'editor-sdk/engines'

// Only for these known notices. A general editor should supply reviewed source ranges.
function locate(text: string, term: string): [number, number] {
  const start = text.indexOf(term)
  if (start < 0 || start !== text.lastIndexOf(term)) throw Error('Expected one occurrence of ' + term)
  return [start, start + term.length]
}

export function notices(guests: string, crew: string) {
  const editor = federate({
    guests: sourceText('guests.md', guests, {
      gate: locate(guests, 'Pine Gate'),
      time: locate(guests, '18:30'),
    }),
    crew: sourceText('crew.md', crew, { gate: locate(crew, 'Pine Gate') }),
  })
  const move = assign('relocate', 'Change both gates and the guest meeting time together', {
    gate: { to: ['guests.gate', 'crew.gate'], value: 'Pine Gate', choices: ['Pine Gate', 'Lake Gate'] },
    time: {
      to: 'guests.time',
      value: '18:30',
      valid: (value) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value)),
    },
  })
  const host = expose(editor, 'planner', [move])
  return { editor, host }
}
