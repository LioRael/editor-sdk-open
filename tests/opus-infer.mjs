import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { model } from './flagship-cases.mjs'
export const system = 'Return only a JSON object with the requested string fields. Write finished copy.'
const cli = promisify(execFile)
export async function infer(prompt, cwd, meta) {
  const request = cli(
    'claude',
    [
      '-p',
      '--model',
      model,
      '--effort',
      meta.effort,
      '--tools',
      '',
      '--strict-mcp-config',
      '--setting-sources',
      '',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--system-prompt',
      system,
      '--output-format',
      'json',
    ],
    {
      cwd,
      timeout: 240000,
      env: { ...process.env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(meta.maxOutput) },
    },
  )
  request.child.stdin.end(prompt)
  const { stdout } = await request
  const res = JSON.parse(stdout)
  if (res.is_error) throw Error(res.result.slice(0, 180))
  assert.deepEqual(Object.keys(res.modelUsage), [model])
  assert(res.num_turns >= 1)
  const {
    inputTokens: input,
    cacheCreationInputTokens: write,
    cacheReadInputTokens: read,
    outputTokens: output,
    webSearchRequests,
  } = res.modelUsage[model]
  assert.equal(webSearchRequests, 0)
  return {
    prompt,
    text: res.result,
    turns: res.num_turns,
    input,
    write,
    read,
    output,
    ms: res.duration_ms,
    apiMs: res.duration_api_ms,
    stop: res.stop_reason,
    model,
  }
}
