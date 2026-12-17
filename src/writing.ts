import { inferConstraints } from './text-constraints.js'
import { complexity, current as requestChecks } from './text-batch.js'
export type TextSlot = {
  to: string
  /** Public instruction describing the role of this field. */
  purpose?: string
  include?: readonly string[]
  /** Public alternative phrasings. At least one must occur. */
  anyOf?: readonly string[]
  /** Local phrases forbidden only in this slot. */
  avoid?: readonly string[]
  /** Local predicates. Only failed checks contribute their public hints to a repair request. */
  checks?: readonly { test: (value: string) => boolean; hint: string }[]
  maxChars?: number
  minWords?: number
}
export type TextBrief = {
  brief: string
  /** Public reader description. Enables concise instructions from the demonstrated change. */
  audience?: string
  /** Transfer supported semantic changes from each example to its own slot. */
  transferConstraints?: boolean
  /** Require new question or exclamation endings and multi-line layouts demonstrated by the author. */
  preserveForm?: boolean
  fields: Readonly<Record<string, TextSlot>>
  /** Resolve a named preset or a numeric rule locally, without sending it to the model. */
  preferences?: readonly string[]
  /** Allow a second request containing only the slots that failed validation. */
  repair?: boolean
  /** Block digit sequences absent from the brief or required phrases. */
  restrictNumbers?: boolean
  /** Local exclusion check. These strings are never sent to the model. */
  exclude?: readonly string[]
  /** Inspect complete text locally. Return aliases to rewrite once, or [] to proceed. */
  validate?: (draft: Readonly<Record<string, string>>) => readonly string[]
}
export type TextRequest = Readonly<{ prompt: string; keys: readonly string[]; attempt: 1 | 2 }>
export type TextGenerator = (
  request: TextRequest,
  signal?: { readonly aborted: boolean },
) => Promise<string>
type Slot = { key: string; before: string; sample: string; current: string; rules: TextSlot }

function normalize(value: string) {
  return value.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ')
}
function contains(text: string, term: string) {
  const needle = normalize(term)
  const word = /[\p{L}\p{N}_]/u
  const bounded = /^[\p{Script=Latin}\p{N}_]/u.test(needle)
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
    if (!bounded || (!word.test(text[i - 1] ?? '') && !word.test(text[i + needle.length] ?? '')))
      return true
  }
  return false
}
function terms(items: readonly string[] = []) {
  if (
    !Array.isArray(items) ||
    items.length > 32 ||
    items.some((x) => typeof x !== 'string' || !x.trim() || x.length > 256)
  )
    throw Error('Invalid text terms')
  return [...items]
}

function shape(example: string) {
  const value = example.trim()
  const ending = value.match(/[.!?。！？…]$/u)?.[0]
  const count = value.split(/\s+/u).length
  const size = count > 1 ? '~' + count + ' words' : '~' + Array.from(value).length + ' chars'
  return ending ? size + ', ends ' + ending : size
}

// Whitelisted form changes only. Source text and matched words stay on the host.
function changeHints(before: string, after: string) {
  const cues: string[] = []
  const added = (re: RegExp) => re.test(after) && !re.test(before)
  if (added(/[?？]\s*$/u)) cues.push('question')
  else if (added(/[!！]\s*$/u)) cues.push('exclamation')
  if (added(/\byou(?:r|rs)?\b|您|你/iu)) cues.push('address reader')
  if (added(/\b(?:we|our|us)\b|我們|我们/iu)) cues.push('first-person plural')
  const lines = (s: string) => s.trim().split(/\r?\n/u).length
  if (lines(after) > 1 && lines(before) !== lines(after)) cues.push(lines(after) + ' lines')
  const length = Array.from(after.trim()).length
  if (length * 2 <= Array.from(before.trim()).length) cues.push('condense')
  return cues
}

/** @internal */
export async function generateText(
  slots: Slot[],
  spec: TextBrief,
  generate: TextGenerator,
  check: () => void,
  signal?: { readonly aborted: boolean },
) {
  const brief = spec.brief
  const repair = spec.repair === true
  if (
    typeof brief !== 'string' ||
    !brief.trim() ||
    brief.length > 8192 ||
    !slots.length ||
    slots.length > 100
  )
    throw Error('Invalid text brief')
  const audience = spec.audience
  if (
    audience !== undefined &&
    (typeof audience !== 'string' || !audience.trim() || audience.length > 256)
  )
    throw Error('Invalid audience')
  const exclude = terms(spec.exclude)
  const validate = spec.validate
  if (validate !== undefined && typeof validate !== 'function') throw Error('Invalid text validator')
  const originals = new Set(slots.map((s) => normalize(s.sample)))
  const responses = new Map<string, string>()
  const hints = new Map<string, string>()
  const semantic = new Map<string, ReturnType<typeof inferConstraints>>()
  const forms = new Map<string, string[]>()
  const feedback = new Map<string, string[]>()
  const issues = new Map<string, string>()
  for (const { key, before, sample, rules } of slots) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key)) throw Error('Invalid slot key')
    for (const n of [rules.maxChars, rules.minWords])
      if (n !== undefined && (!Number.isSafeInteger(n) || n < 1 || n > 65536))
        throw Error('Invalid text bound')
    rules.include = terms(rules.include)
    rules.anyOf = terms(rules.anyOf)
    rules.avoid = terms(rules.avoid)
    const forbidden = (term: string) =>
      [...exclude, ...rules.avoid!].some((t) => contains(normalize(term), t))
    if (rules.include.some(forbidden) || rules.anyOf.some(forbidden))
      throw Error('Conflicting text terms')
    if (
      rules.purpose !== undefined &&
      (typeof rules.purpose !== 'string' || !rules.purpose.trim() || rules.purpose.length > 512)
    )
      throw Error('Invalid text purpose')
    const task = rules.purpose ? 'For ' + key + ', ' + rules.purpose : 'Write the ' + key
    const must = rules.include.length
      ? ' using ' + rules.include.map((t) => JSON.stringify(t)).join(' and ')
      : ''
    const alternatives = rules.anyOf.length
      ? 'one of ' + rules.anyOf.map((t) => JSON.stringify(t)).join('/')
      : ''
    const derived = spec.transferConstraints
      ? inferConstraints(before, sample, [...rules.include, ...rules.anyOf])
      : []
    semantic.set(key, derived)
    if (audience || spec.preserveForm || spec.transferConstraints) {
      const form = changeHints(before, sample)
      if (spec.preserveForm) forms.set(key, form)
      const bounds = [
        rules.minWords ? rules.minWords + '+ words' : '',
        rules.maxChars ? '≤' + rules.maxChars + ' chars' : '',
      ]
      const constraints = [
        rules.purpose,
        ...derived.map((r) => r.hint),
        ...form,
        spec.transferConstraints && bounds.some(Boolean) ? '' : shape(sample).split(',')[0],
        ...bounds,
        rules.include.length ? 'use ' + rules.include.map((t) => JSON.stringify(t)).join(',') : '',
        alternatives,
      ]
      hints.set(key, key + ': ' + constraints.filter(Boolean).join('; '))
    } else
      hints.set(
        key,
        task + must + ' (' + shape(sample) + ').' + (alternatives ? ' Use ' + alternatives + '.' : ''),
      )
  }
  const digits = (s: string) => s.normalize('NFKC').match(/\p{Nd}+/gu) ?? []
  const known = new Set(
    [brief, ...slots.flatMap((s) => [...(s.rules.include ?? []), ...(s.rules.anyOf ?? [])])].flatMap(
      digits,
    ),
  )
  for (const attempt of [1, 2] as const) {
    const pending = slots.filter((s) => !responses.has(s.key))
    const keys = pending.map((s) => s.key)
    const prompt = [
      audience ? brief + '\nJSON for ' + audience + ':' : brief,
      ...pending.map(({ key, rules }) => {
        const problem = issues.get(key)
        if (!problem) return hints.get(key)
        const fix =
          problem === 'too long'
            ? 'Limit to ' + rules.maxChars + ' characters'
            : problem === 'too short'
              ? 'Use at least ' + rules.minWords + ' words'
              : problem === 'unknown number'
                ? 'Omit extra numbers'
                : problem
        const advice = feedback.get(key) ?? []
        if (problem !== 'failed local check') advice.unshift(fix)
        return hints.get(key) + ' ' + advice.join('. ') + '.'
      }),
      ...(audience ? [] : ['Return finished copy as JSON: ' + keys.join(', ') + '.']),
    ].join('\n')
    if (prompt.length > 32768) throw Error('Text request too large')
    check()
    const request = Object.freeze({ prompt, keys: Object.freeze(keys), attempt })
    complexity.set(
      request,
      1 +
        Math.floor(prompt.length / 512) +
        Number(!!validate) +
        (pending.length - 1) +
        pending.reduce(
          (n, { key, rules }) =>
            n +
            semantic.get(key)!.length +
            Number(!!rules.anyOf?.length) +
            Number(!!rules.avoid?.length),
          0,
        ),
    )
    requestChecks.set(request, check)
    let raw: string
    try {
      raw = await generate(request, signal)
    } finally {
      requestChecks.delete(request)
    }
    check()
    if (typeof raw !== 'string' || raw.length > 65536) throw Error('Invalid text response')
    const values = JSON.parse(raw)
    if (
      !values ||
      typeof values !== 'object' ||
      Array.isArray(values) ||
      Object.keys(values).some((key) => !keys.includes(key))
    )
      throw Error('Unexpected text slot')
    for (const { key, rules, current } of pending) {
      const value = Object.hasOwn(values, key) ? values[key] : undefined
      if (value !== undefined && typeof value !== 'string') throw Error('Expected text')
      const text = normalize(value ?? '')
      let problem: string | undefined
      if (!text) problem = 'missing'
      else if (spec.restrictNumbers && digits(text).some((n) => !known.has(n)))
        problem = 'unknown number'
      else if (
        originals.has(text) ||
        text === normalize(current) ||
        exclude.some((t) => contains(text, t)) ||
        rules.avoid?.some((t) => contains(text, t))
      )
        problem = 'rewrite for new subject'
      else if ([...responses.values()].some((other) => normalize(other) === text)) problem = 'duplicate'
      else if (rules.include?.some((t) => !contains(text, t))) problem = 'missing term'
      else if (rules.anyOf?.length && !rules.anyOf.some((t) => contains(text, t)))
        problem = 'missing alternative'
      else if (rules.maxChars && Array.from(value).length > rules.maxChars) problem = 'too long'
      else if (rules.minWords && wordCount(text) < rules.minWords) problem = 'too short'
      else if (forms.has(key)) {
        const observed = changeHints('', value)
        const missing = forms
          .get(key)!
          .find(
            (cue) =>
              (cue === 'question' || cue === 'exclamation' || cue.endsWith(' lines')) &&
              !observed.includes(cue),
          )
        if (missing) problem = 'use ' + missing
      }
      problem ??= semantic.get(key)?.find((r) => !r.accepts(text))?.hint
      if (text && rules.checks?.length) {
        const failed: string[] = []
        for (const { test, hint } of rules.checks) {
          const passed = test(value)
          check()
          if (typeof passed !== 'boolean') throw Error('Invalid text check result')
          if (!passed) failed.push(hint)
        }
        if (failed.length) {
          feedback.set(key, failed)
          problem ??= 'failed local check'
        }
      }
      if (problem) issues.set(key, problem)
      else {
        responses.set(key, value)
        issues.delete(key)
      }
    }
    if (!issues.size && validate) {
      const invalid = validate(Object.freeze(Object.fromEntries(responses)))
      check()
      if (
        !Array.isArray(invalid) ||
        invalid.length > slots.length ||
        invalid.some((key) => !responses.has(key))
      )
        throw Error('Invalid text validation result')
      for (const key of invalid) {
        responses.delete(key)
        issues.set(key, 'align with brief')
      }
    }
    if (!issues.size) return responses
    if (!repair) break
  }
  throw Error('Text requirements failed: ' + [...issues].map(([k, v]) => k + ' ' + v).join(', '))
}

function wordCount(text: string) {
  if (!/\p{Script=Han}/u.test(text)) return text.split(/\s+/u).length
  return Array.from(new Intl.Segmenter('zh', { granularity: 'word' }).segment(text)).filter(
    (part) => part.isWordLike,
  ).length
}
