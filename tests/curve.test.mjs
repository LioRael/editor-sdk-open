import test from 'node:test'
import assert from 'node:assert/strict'
import { linear, progress, split } from 'editor-sdk/motion'
test('inserting a key preserves the complete sampled motion', () => {
  let worst = 0,
    count = 0
  for (const curve of [linear, [0.42, 0, 0.58, 1], [0.1, 0.8, 0.3, 0.95], [0, 0, 0, 1], [1, 0, 1, 1]]) {
    for (const time of [0.001, 0.2, 0.65, 0.999]) {
      const { left, right, value } = split(curve, time)
      for (let i = 0; i <= 4000; i++) {
        const x = i / 4000
        const y =
          x < time
            ? value * progress(left, x / time)
            : value + (1 - value) * progress(right, (x - time) / (1 - time))
        worst = Math.max(worst, Math.abs(y - progress(curve, x)))
        count++
      }
    }
  }
  console.log({ count, worst })
  assert(worst < 1e-7)
  assert.throws(() => split([1, 0, 0, 1], 0.6), /cannot be split/)
})

test('sampling clamps endpoints, reads the destination curve and locates keys without copying', async () => {
  const { sample, segment } = await import('editor-sdk/motion')
  const points = [
    { time: 5, value: 10 },
    { time: 10, value: 20, curve: [0, 0, 1, 0] },
  ]
  assert.equal(sample(points, 0), 10)
  assert.equal(sample(points, 11), 20)
  assert(Math.abs(sample(points, 7.5) - 11.25) < 1e-6)
  const ids = Array.from({ length: 10000 }, (_, i) => i)
  let reads = 0
  const result = segment(ids, 10001, (id) => {
    reads++
    return id * 2
  })
  assert.deepEqual(result, { a: 5000, b: 5001, x: 0.5 })
  assert(reads <= 16)
})
