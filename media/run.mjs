import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { sample } from 'editor-sdk/motion'
import assert from 'node:assert/strict'
const bin = mkdtempSync(tmpdir() + '/orbit-') + '/render'
execFileSync('clang++', ['-std=c++17', '-O2', 'media/orbit.cpp', '-o', bin])
const s = session({
  radius: { source: 'argv[1]', value: 12, min: 1, max: 45 },
  phase: { source: 'argv[2]', value: 0, min: 0, max: 1 },
})
const h = connect(s, 'media', ['radius'])
const frame = (phase = s.read('phase')) =>
  execFileSync(bin, [String(s.read('radius')), String(phase)], { timeout: 2000 })
s.commit([s.edit('phase', 0.25)])
const before = frame()
h.accept(h.tools.propose([s.edit('radius', 30)]).key)
const after = frame()
assert.notDeepEqual(before, after)
assert.equal(s.read('phase'), 0.25)
s.undo()
assert.deepEqual(frame(), before)
s.redo()
for (const [name, input] of Object.entries({ before, after }))
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', 'pipe:0', 'evidence/' + name + '.png'], {
    input,
  })
const phaseTrack = [
  { time: 0, value: 0 },
  { time: 12, value: s.read('phase'), curve: [0.42, 0, 0.58, 1] },
  { time: 48, value: 1, curve: [0.42, 0, 0.58, 1] },
]
assert.deepEqual(frame(sample(phaseTrack, 12)), after)
execFileSync(
  'ffmpeg',
  [
    '-loglevel',
    'error',
    '-y',
    '-f',
    'image2pipe',
    '-vcodec',
    'ppm',
    '-framerate',
    '24',
    '-i',
    'pipe:0',
    '-pix_fmt',
    'yuv420p',
    'evidence/orbit.mp4',
  ],
  { input: Buffer.concat(Array.from({ length: 48 }, (_, i) => frame(sample(phaseTrack, i)))) },
)
