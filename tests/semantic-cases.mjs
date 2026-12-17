function task(id, audience, brief, before, example, include, maxChars = 110) {
  return {
    id,
    audience,
    brief,
    fields: {
      notice: { before, example, include, maxChars, minWords: 2, purpose: 'write a short notice' },
    },
    exclude: [],
  }
}
export const cases = [
  task(
    'gallery',
    'gallery guests',
    'The west entrance is closed. Use the garden gate.',
    'Visit today via the plaza.',
    'Visit via the plaza.',
    ['garden gate'],
  ),
  task(
    'delivery',
    'subscribers',
    'Possible interruption to podcast downloads during maintenance.',
    'Streams will pause.',
    'Streams may pause.',
    ['downloads'],
  ),
  task('studio', '工作室會員', '夜間開放，陶藝室除外。', '全館開放。', '全館開放，展廳除外。', [
    '陶藝室',
  ]),
  task(
    'rides',
    'night shift staff',
    'After a flood warning, shuttle riders can request a possible taxi reimbursement. Contractors are excluded. Riders must submit receipts.',
    'Today all members automatically get a guaranteed refund.',
    'If a show is cancelled, members may request a refund, except guests.',
    ['receipts', 'contractors'],
    230,
  ),
]
