import { cases as original } from './creative-cases.mjs'
const audiences = { offline: 'note owners', exhibit: '臺北參觀者', ferry: 'stranded passengers' }
export const cases = original
  .filter((c) => audiences[c.id])
  .map((c) => ({ ...c, audience: audiences[c.id] }))
cases.push(
  {
    id: 'passes',
    audience: 'festival guests',
    brief:
      'A rain delay moves the courtyard film indoors. Reserved seats remain valid. Walk-ins must join a waitlist. Joining does not guarantee entry.',
    fields: {
      title: {
        before: 'Entrance updates',
        example: 'Do you have a pass?',
        purpose: 'Help readers check their situation',
        include: ['you'],
        maxChars: 42,
      },
      detail: {
        before: 'Notice',
        example: 'Badge holders enter here.\nOthers collect a map.',
        purpose: 'Separate the two admission rules',
        include: ['reserved', 'walk-ins', 'waitlist'],
        maxChars: 108,
      },
      action: { example: 'View map', purpose: 'Join the queue', include: ['waitlist'], maxChars: 20 },
      note: {
        example: 'The garden is closed.',
        purpose: 'Explain the change and uncertainty',
        include: ['indoors'],
        anyOf: ['guarantee', 'guaranteed', 'assured'],
        maxChars: 90,
      },
    },
    exclude: ['badge', 'map', 'garden'],
  },
  {
    id: 'archive',
    audience: '照片管理員',
    brief:
      '以繁體中文說明相簿封存。封存僅從首頁隱藏相簿，原始照片仍可搜尋。取消封存可恢復顯示，不會建立副本。',
    fields: {
      title: {
        before: '管理圖片',
        example: '要移除標籤嗎？',
        purpose: '確認操作',
        include: ['封存'],
        maxChars: 16,
      },
      detail: {
        example: '此操作會清除標籤。',
        purpose: '顯示範圍與搜尋',
        include: ['首頁', '搜尋'],
        maxChars: 38,
      },
      note: {
        example: '您可以隨時編輯。',
        purpose: '復原方式與副本',
        include: ['取消封存'],
        anyOf: ['副本', '複製'],
        maxChars: 32,
      },
      action: {
        example: '確認移除',
        purpose: '執行按鈕',
        include: ['封存'],
        avoid: ['取消'],
        maxChars: 7,
      },
    },
    exclude: ['標籤', '刪除原始'],
  },
  {
    id: 'drafts',
    audience: 'coauthors',
    brief:
      'Your teammate edited the shared draft while you were offline. Your changes are only on this device. Compare versions before choosing. Opening comparison never overwrites either version. No automatic merge.',
    fields: {
      title: {
        before: 'Options',
        example: 'Which plan suits you?',
        purpose: 'Orient the reader to two versions',
        include: ['you'],
        maxChars: 44,
      },
      detail: {
        example: 'A new plan is available.',
        purpose: 'Contrast teammate and local changes',
        include: ['teammate', 'this device'],
        maxChars: 102,
      },
      note: {
        example: 'You can change plans later.',
        purpose: 'Reassure about comparison and merging',
        include: ['merge'],
        anyOf: ['overwrite', 'replace', 'overwrites', 'replaces'],
        maxChars: 94,
      },
      action: {
        example: 'See plans',
        purpose: 'Open comparison',
        include: ['compare'],
        avoid: ['merge'],
        maxChars: 21,
      },
    },
    exclude: ['plans', 'subscription'],
  },
)
export const arms = ['A', 'B', 'C0', 'C', 'D', 'D-old', 'P']
export const model = 'claude-opus-5-5'
export const rounds = 2
