import { cases as previous } from './strong-cases.mjs'
const purposes = [
  ['Name the concert', 'Invite people to the rooftop'],
  ['Name the guide', 'Tell readers where to look for a heron'],
  ['Name the loaf', 'Introduce the small bakery’s new loaf'],
  ['Name the workshop', 'Invite the reader to attend', 'Write a two-word booking button'],
  [
    'Explain the connection problem in three words',
    'Reassure the user about local storage',
    'Label the retry button',
  ],
  ['寫展覽名稱', '告知入場條件', '寫預約按鈕文字'],
]
export const cases = previous.map((c, i) => ({
  ...c,
  fields: Object.fromEntries(
    Object.entries(c.fields).map(([k, f], j) => [k, { ...f, purpose: purposes[i][j] }]),
  ),
}))
cases.push(
  {
    id: 'ferry',
    brief: 'A ferry has been cancelled due to fog. Direct passengers to Dock 4 for refunds.',
    fields: {
      title: {
        example: 'Bus service interrupted',
        purpose: 'Announce the cancellation',
        include: ['ferry'],
        minWords: 2,
        maxChars: 42,
      },
      detail: {
        example: 'Snow has closed the bridge.',
        purpose: 'Explain the cause',
        include: ['fog'],
        maxChars: 72,
      },
      action: {
        example: 'Find replacement buses',
        purpose: 'Tell passengers where to request refunds',
        include: ['Dock 4', 'refunds'],
        maxChars: 40,
      },
    },
    exclude: ['buses', 'bridge', 'snow'],
  },
  {
    id: 'library',
    brief: '邀請讀者參加週三的圖書館詩歌朗讀會，憑借書證入場。請用繁體中文。',
    fields: {
      title: { example: '週末的油畫課', purpose: '寫活動名稱', include: ['詩歌'], maxChars: 16 },
      detail: {
        example: '帶著畫筆來公園。',
        purpose: '說明日期與入場方式',
        include: ['週三', '借書證'],
        maxChars: 28,
      },
      action: { example: '查看地圖', purpose: '寫加入行事曆的按鈕', include: ['行事曆'], maxChars: 10 },
    },
    exclude: ['畫筆', '油畫', '公園'],
  },
  {
    id: 'coffee',
    brief: 'Introduce a new decaf coffee from Peru. Describe its cocoa aroma and offer a tasting.',
    fields: {
      title: {
        example: 'New harvest tea',
        purpose: 'Name the coffee and its origin',
        include: ['Peru', 'decaf'],
        maxChars: 40,
      },
      detail: {
        example: 'Enjoy the scent of jasmine.',
        purpose: 'Describe the aroma',
        include: ['cocoa'],
        maxChars: 72,
      },
      action: {
        example: 'Order now',
        purpose: 'Invite readers to taste the coffee',
        include: ['taste'],
        maxChars: 24,
      },
    },
    exclude: ['tea', 'jasmine'],
  },
)

export function unknownNumber(text, c) {
  const digits = (s) => s.normalize('NFKC').match(/\p{Nd}+/gu) ?? []
  const allowed = digits([c.brief, ...Object.values(c.fields).flatMap((f) => f.include)].join(' '))
  return digits(text).some((d) => !allowed.includes(d))
}
