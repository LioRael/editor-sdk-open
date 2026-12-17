import type { Edit, Field, Value } from 'editor-sdk'
import { beat, curve, duration, keys, motion, s, tracks } from './model'
import type { Curve } from 'editor-sdk/motion'
const ns = 'http://www.w3.org/2000/svg'
export function animatedSVG(read: (id: string) => Value) {
  const root = document.querySelector('#print')!.cloneNode(true) as SVGSVGElement
  root.setAttribute('data-orbit-study', '1')
  function animate(node: Element, name: string, scale = 1, cx = false, primary = true) {
    const list = keys(name)
    const animation = document.createElementNS(ns, cx ? 'animate' : 'animateTransform')
    animation.setAttribute('attributeName', cx ? 'cx' : 'transform')
    if (!cx) animation.setAttribute('type', 'rotate')
    animation.setAttribute('dur', duration + 'ms')
    animation.setAttribute('repeatCount', 'indefinite')
    animation.setAttribute('calcMode', 'spline')
    animation.setAttribute('values', list.map((k) => Number(read(k + '.value')) * scale).join(';'))
    animation.setAttribute('keyTimes', list.map((k) => Number(read(k + '.time')) / duration).join(';'))
    animation.setAttribute(
      'keySplines',
      list
        .slice(1)
        .map((k) => curve(k, read).join(' '))
        .join(';'),
    )
    if (primary) {
      animation.setAttribute('data-track', name)
      animation.setAttribute('data-keys', list.map((k) => k.split('.')[1]).join(' '))
    }
    node.append(animation)
  }
  animate(root.querySelector('[data-rotation]')!, 'Rotation')
  animate(root.querySelector('[data-orbit]')!, 'Orbit')
  root.querySelectorAll('ellipse').forEach((el, i) => {
    if (i === 6) return
    animate(el, 'Spread', (i - 6) * 0.75, true, i === 7)
    animate(el, 'Spread', (i - 6) * 0.43, false, false)
  })
  return new XMLSerializer().serializeToString(root)
}
function invalid(): never {
  throw Error('Choose an animated Orbit SVG with valid keyframes')
}
function number(raw: string) {
  if (!raw?.trim() || !Number.isFinite(Number(raw))) invalid()
  return Number(raw)
}
// Read only known native attributes. Never mount nodes from the input document.
export function loadSVG(text: string) {
  if (text.length > 4_000_000 || /<!DOCTYPE/i.test(text)) invalid()
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
  if (
    root.namespaceURI !== ns ||
    root.localName !== 'svg' ||
    root.getAttribute('data-orbit-study') !== '1' ||
    root.querySelector('parsererror')
  )
    invalid()
  const offset = root
    .querySelector('[data-offset]')
    ?.getAttribute('transform')
    ?.match(/^translate\(([-.\d]+) 0\)$/)
  const title = root.querySelector('[data-offset] text')?.textContent
  const ink = root.querySelector('[data-ink]')?.getAttribute('stroke')
  if (!title || !ink || !offset) invalid()
  const add: Record<string, Field> = {}
  const values = new Map<string, Value>([
    ['Title', title],
    ['Ink', ink],
    ['Offset', number(offset[1])],
  ])
  for (const name of tracks) {
    const el = root.querySelector('[data-track="' + name + '"]')
    if (!el || el.getAttribute('dur') !== duration + 'ms') invalid()
    const parts = (attr: string, separator: string) =>
      el.getAttribute(attr)?.split(separator) ?? invalid()
    const ids = parts('data-keys', ' '),
      times = parts('keyTimes', ';').map(number),
      data = parts('values', ';').map(number)
    const curves = parts('keySplines', ';').map((part) => part.trim().split(/\s+/).map(number))
    if (
      ids.length < 2 ||
      ids[0] !== '0' ||
      ids.at(-1) !== '3' ||
      new Set(ids).size !== ids.length ||
      times.length !== ids.length ||
      data.length !== ids.length ||
      curves.length !== ids.length - 1 ||
      times[0] !== 0 ||
      times.at(-1) !== 1
    )
      invalid()
    if (name === 'Spread') {
      const ellipses = root.querySelectorAll('[data-rotation] > ellipse')
      if (ellipses.length !== 13) invalid()
      ellipses.forEach((ellipse, i) => {
        if (i === 6) return
        for (const [attribute, factor] of [
          ['cx', 0.75],
          ['transform', 0.43],
        ] as const) {
          const child = ellipse.querySelector('[attributeName="' + attribute + '"]')
          if (
            !child ||
            ['dur', 'keyTimes', 'keySplines', 'calcMode', 'repeatCount'].some(
              (attr) => child.getAttribute(attr) !== el.getAttribute(attr),
            )
          )
            invalid()
          const list = child.getAttribute('values')?.split(';').map(number)
          if (
            !list ||
            list.length !== ids.length ||
            list.some((v, j) => Math.abs(v - (data[j] / 0.75) * (i - 6) * factor) > 1e-8)
          )
            invalid()
        }
      })
    }
    ids.forEach((id, i) => {
      if (
        !/^(0|[1-9]\d{0,14})$/.test(id) ||
        (i > 0 && (curves[i - 1].length !== 4 || times[i] <= times[i - 1]))
      )
        invalid()
      const time = Math.round(times[i] * duration)
      if (Math.abs(time - times[i] * duration) > 1e-6) invalid()
      const fields = beat(
        name + '.' + id,
        time,
        data[i] / (name === 'Spread' ? 0.75 : 1),
        curves[i - 1] as [number, number, number, number],
      )
      for (const [key, f] of Object.entries(fields)) {
        if (!s.has(key)) add[key] = f
        values.set(key, f.value)
      }
    })
  }
  const edits: Edit[] = []
  for (const [id, value] of values) if (s.has(id) && s.read(id) !== value) edits.push(s.edit(id, value))
  return s.rebind({ add, edits, remove: motion().filter((id) => !values.has(id)) })
}
