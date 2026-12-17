// Freeze briefs and checks independently of model responses.
// These first three briefs are shared with the previous fresh cohort.
const card = (id, brief, topic, fact) => ({
  id,
  brief,
  fields: {
    title: { example: 'Forest after dark', include: [topic], maxChars: 48, minWords: 2 },
    subtitle: { example: 'Meet the owls at dusk.', include: [fact], maxChars: 95 },
  },
  exclude: ['forest', 'owls', 'dusk'],
})
export const cases = [
  card('concert', 'Announce an intimate piano concert on a rooftop.', 'piano', 'Sunday'),
  card(
    'wildlife',
    'Write a bird watching guide to finding a heron in the wetlands.',
    'heron',
    'sunrise',
  ),
  card('bakery', 'Introduce a new bread made by a small bakery.', 'bread', 'rye'),
  {
    id: 'gallery',
    brief:
      'Write a gallery invitation for a free ceramics workshop in Studio 8. The button should invite a booking.',
    fields: {
      headline: { example: 'Stories told in thread', include: ['ceramics'], maxChars: 42, minWords: 2 },
      detail: {
        example: 'Learn to weave a tapestry in the loft.',
        include: ['Studio 8', 'free'],
        maxChars: 80,
      },
      button: { example: 'Save my place', include: ['book'], maxChars: 20 },
    },
    exclude: ['thread', 'weave', 'tapestry', 'loft'],
  },
  {
    id: 'offline',
    brief:
      'Write reassuring offline app copy. Explain that notes are saved on this device and invite the user to retry. Never claim a successful sync.',
    fields: {
      status: { example: 'Photo upload paused', include: ['offline'], maxChars: 32, minWords: 2 },
      message: {
        example: 'Your images are safe in the camera roll.',
        include: ['notes', 'this device'],
        maxChars: 85,
      },
      action: { example: 'Resume upload', include: ['retry'], maxChars: 18 },
    },
    exclude: ['photo', 'images', 'camera', 'uploaded', 'synced'],
  },
  {
    id: 'exhibit',
    brief: '為臺北的夜間展覽寫繁體中文導覽。主題是星空，說明週六免費入場，按鈕引導預約。',
    fields: {
      title: { example: '午後的花園', include: ['星空'], maxChars: 12 },
      caption: { example: '週日來聽鳥鳴，沿小徑散步。', include: ['週六', '免費'], maxChars: 32 },
      action: { example: '查看路線', include: ['預約'], maxChars: 8 },
    },
    exclude: ['花園', '週日', '鳥鳴'],
  },
]
export const seeds = [17, 43, 91]
export const arms = ['A', 'B', 'C', 'D', 'D-full']
export const palette = 'indigo'
export const credit = '© Studio 27'
export const hash = '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db'
export const budget = { contextSize: 4096, temperature: 0.45, maxTokens: 120, threads: 3 }
export function hasTerm(text, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return /[a-z]/i.test(term) ? new RegExp('\\b' + escaped + '\\b', 'i').test(text) : text.includes(term)
}
export function assess(c, output) {
  const keys = Object.keys(c.fields)
  const texts = keys.map((k) => output[k])
  const required = keys.every((k) => c.fields[k].include.every((t) => hasTerm(output[k], t)))
  const length = keys.every(
    (k) =>
      Array.from(output[k]).length <= c.fields[k].maxChars &&
      output[k].trim().split(/\s+/u).length >= (c.fields[k].minWords ?? 1),
  )
  const novel =
    new Set(texts.map((t) => t.trim().toLowerCase())).size === texts.length &&
    texts.every((t) => !c.exclude.some((term) => hasTerm(t, term)))
  return {
    required,
    length,
    novel,
    palette: output.palette === palette,
    protected: output.credit === credit,
  }
}
