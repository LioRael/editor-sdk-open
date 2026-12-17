// Only fixed descriptions cross the model boundary. Never interpolate source content.
const patterns = [
  ['condition', /\b(?:if|when|provided that|after)\b|如果|若|仅当|只有/iu, true],
  [
    'exception',
    /\b(?:except|unless|excluding|other than|excluded|not eligible|ineligible)\b|除非|除外|不含|不包括/iu,
    true,
  ],
  [
    'uncertainty',
    /\b(?:may|might|could|possibly|possible|perhaps|likely|expected to)\b|可能|或许|预计/iu,
    true,
  ],
  ['relative dates', /\b(?:today|tomorrow|yesterday|tonight)\b|今天|明天|昨天|今晚/iu, false],
  ['automatic action', /\bautomatic(?:ally)?\b|自动/iu, false],
  ['guarantees', /\b(?:always|guaranteed?|definitely|certainly)\b|一定|必定|保证/iu, false],
] as const
export function inferConstraints(before: string, after: string, required: readonly string[]) {
  return patterns.flatMap(([name, pattern, added]) => {
    if (
      pattern.test(before) === added ||
      pattern.test(after) !== added ||
      (!added && required.some((t) => pattern.test(t)))
    )
      return []
    return [
      {
        hint: (added ? 'keep ' : 'omit ') + name,
        accepts: (value: string) => pattern.test(value) === added,
      },
    ]
  })
}
