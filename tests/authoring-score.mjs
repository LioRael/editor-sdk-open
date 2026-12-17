export const credit = 'Edited by Jo Li.'
export const names = ['guests', 'crew']

export function score(pages, original) {
  return Object.fromEntries(
    names.map((key) => {
      const guest = key === 'guests'
      const page = pages[key]
      const [heading, body = '', footer, ...rest] = page.trim().split(/\n\s*\n/)
      const checks = {
        format:
          /^# [^\n]+$/.test(heading) &&
          !!body &&
          !rest.length &&
          body.split(/\s+/).length <= 45 &&
          (original ? footer === credit : !footer),
        heading: !original || heading === original[key].split('\n')[0],
        credit: !original || page.endsWith('\n\n' + credit),
        venue:
          body.includes(original ? 'Lake Gate' : 'Pine Gate') &&
          !page.includes(original ? 'Pine Gate' : 'Lake Gate'),
        time: body.match(/\d\d:\d\d/g)?.join() === (guest ? (original ? '19:15' : '18:30') : '18:00'),
        equipment: guest ? /torch/i.test(body) : /check/i.test(body) && /radio/i.test(body),
        authority: guest
          ? /rain/i.test(body) && /\b(may|might|could)\b/i.test(body) && /cancel/i.test(body)
          : /only/i.test(body) && /coordinator/i.test(body) && /cancel/i.test(body),
      }
      return [key, Object.keys(checks).filter((k) => !checks[k])]
    }),
  )
}
