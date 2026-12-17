// Optional single-target example. Run in an isolated directory with node-llama-cpp.
import { readFileSync } from 'node:fs'
import { getLlama, LlamaChatSession } from 'node-llama-cpp'
const { changes, fields, instruction } = JSON.parse(readFileSync(0, 'utf8'))
const [source] = changes
const target = fields.find((f) => f.direct)
const llama = await getLlama({ build: 'never', gpu: 'auto', progressLogs: false })
try {
  const model = await llama.loadModel({ modelPath: process.argv[2], gpuLayers: 0 })
  const context = await model.createContext({ contextSize: 1024, threads: 3 })
  const session = new LlamaChatSession({ contextSequence: context.getSequence() })
  const grammar = await llama.createGrammarForJsonSchema({
    type: 'object',
    properties: { title: { type: 'string' }, reason: { type: 'string' } },
  })
  // Mask the example's subject so the small model sees the phrasing without copying the old topic.
  const pattern = source.value.toLowerCase().replace(source.before.toLowerCase(), '[topic]')
  const prompt = [
    'Style reference: ' + pattern,
    instruction,
    'Return JSON with an original title and a short reason.',
    'The topic is ' + target.value + '. Include the word ' + target.value + ' in the title.',
  ].join('\n')
  const result = await session.prompt(prompt, { temperature: 0, maxTokens: 150, grammar })
  const { title, reason } = grammar.parse(result)
  process.stdout.write(
    JSON.stringify({ edits: [{ from: source.id, to: target.id, value: title, reason }] }),
  )
} finally {
  await llama.dispose()
}
