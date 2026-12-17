import { existsSync, mkdtempSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
const cwd = mkdtempSync(tmpdir() + '/consumer-')
const archive = execFileSync('npm', ['pack', '--silent', '--pack-destination', cwd], {
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .at(-1)
writeFileSync(cwd + '/package.json', '{"type":"module","private":true}')
execFileSync('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', './' + archive], { cwd })
if (existsSync(cwd + '/node_modules/@modelcontextprotocol/sdk')) throw Error('Unexpected MCP dependency')
writeFileSync(
  cwd + '/use.ts',
  `import {session} from 'editor-sdk'
import {connect} from 'editor-sdk/agent'
import {sample} from 'editor-sdk/motion'
import {actionTools} from 'editor-sdk/tools'
if(sample([{time:0,value:2},{time:1,value:4}],.5)!==3)throw Error('sampling')
const s=session({x:{source:'test',value:1}})
const api=connect(s,'local',['x'])
if(actionTools(api.tools).discover().actions.length)throw Error('Unexpected actions')
const {key}=api.tools.propose([s.edit('x',42)])
api.accept(key)
if(s.read('x')!==42)throw Error('consumer')
`,
)
execFileSync(
  process.cwd() + '/node_modules/.bin/tsc',
  ['--module', 'nodenext', '--strict', '--target', 'es2022', 'use.ts'],
  { cwd },
)
execFileSync(process.execPath, ['use.js'], { cwd })
console.log('Offline consumer passed', archive)

const dependencies = ['prosemirror-state', 'prosemirror-model'].map(
  (name) =>
    name + '@' + JSON.parse(readFileSync('node_modules/' + name + '/package.json', 'utf8')).version,
)
execFileSync('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', ...dependencies], { cwd })
const installed = cwd + '/node_modules/editor-sdk/'
for (const ref of ['writing', 'authoring']) {
  const root = installed + 'skills/editor-sdk/'
  if (
    !readFileSync(root + 'SKILL.md', 'utf8').includes('references/' + ref + '.md') ||
    !readFileSync(root + 'references/' + ref + '.md', 'utf8').trim()
  )
    throw Error('Missing skill reference')
}
copyFileSync(installed + 'examples/publishing.ts', cwd + '/publishing.ts')
copyFileSync(installed + 'examples/stylesheet.ts', cwd + '/stylesheet.ts')
copyFileSync(installed + 'examples/remote-note.ts', cwd + '/remote-note.ts')
copyFileSync(installed + 'examples/shared.ts', cwd + '/shared.ts')
copyFileSync(installed + 'examples/history.ts', cwd + '/history.ts')
copyFileSync(installed + 'examples/relocate.ts', cwd + '/relocate.ts')
copyFileSync(installed + 'examples/report.ts', cwd + '/report.ts')
copyFileSync(installed + 'examples/demonstrate.ts', cwd + '/demonstrate.ts')
copyFileSync(installed + 'examples/infer.ts', cwd + '/infer.ts')
copyFileSync(installed + 'examples/spans.ts', cwd + '/spans.ts')
copyFileSync(installed + 'examples/intent.ts', cwd + '/intent.ts')
copyFileSync(installed + 'examples/transfer.ts', cwd + '/transfer.ts')
copyFileSync(installed + 'examples/writing.ts', cwd + '/writing.ts')
copyFileSync(installed + 'examples/briefs.ts', cwd + '/briefs.ts')
const readme = readFileSync(installed + 'README.md', 'utf8')
const start = readme.split('## Start with the editing contract')[0]
const quickstart = [...start.matchAll(/`{3}js\n([\s\S]*?)`{3}/g)].map((m) => m[1])
if (quickstart.length !== 2) throw Error('Missing browser quick start')
writeFileSync(
  cwd + '/quick.ts',
  quickstart.join('\n') +
    `
if(decision.status!=='pending'||editor.read('width')!==90)throw Error('Premature change')
review.accept()
if(editor.read('width')!==120||editor.read('height')!==120)throw Error('Missing approval')
if(false){
  // @ts-expect-error The assignment takes a number.
  square.commit(editor,{size:'wide'})
  // @ts-expect-error Supply the public parameter rather than a field ID.
  square.commit(editor,{width:80})
}
`,
)
const guide = readFileSync(installed + 'docs/guide.md', 'utf8')
const snippets = [...guide.matchAll(/`{3}ts\n([\s\S]*?)`{3}/g)].map((match) => match[1])
if (!snippets.length) throw Error('Missing SDK snippets')
writeFileSync(cwd + '/guide.ts', snippets.join('\n'))

writeFileSync(
  cwd + '/types.ts',
  `import {engine,federate} from 'editor-sdk/engines'
import {action,view,demonstrate} from 'editor-sdk'
import {connect} from 'editor-sdk/agent'
// @ts-expect-error A renderer cannot read an undeclared field.
view({name:'x',mediaType:'text/plain',description:'X',targets:['x']},read=>read('other'))
const s=federate({a:engine({x:1},{x:{source:'a',read:s=>s.x}},s=>s)})
// @ts-expect-error An engine snapshot has a concrete native state.
s.adopt(s.snapshot('a'),{x:'wrong'})
// @ts-expect-error Unknown engine.
s.snapshot('missing')
// @ts-expect-error A persistence callback must acknowledge the storage transaction synchronously.
federate({a:engine({x:1},{x:{source:'a',read:s=>s.x}},s=>s)},{persist: async () => true})
// @ts-expect-error Mappings cannot contain executable operations.
demonstrate(s,{name:'x',description:'x',mappings:[{from:'a.x',to:'y',mode:'evaluate'}]})
const scoped=connect(s,'worker',['a.x'])
// @ts-expect-error Contract installation is a host capability.
scoped.tools.setContract({})
const command=action({name:'set',description:'Set x',targets:['a.x'],parameters:{n:{value:1}}},({n})=>({'a.x':n}))
// @ts-expect-error Invalid action argument.
command.commit(s,{n:'wrong'})
`,
)
execFileSync(
  process.cwd() + '/node_modules/.bin/tsc',
  [
    '--module',
    'nodenext',
    '--strict',
    '--target',
    'es2022',
    'publishing.ts',
    'stylesheet.ts',
    'remote-note.ts',
    'shared.ts',
    'history.ts',
    'report.ts',
    'relocate.ts',
    'demonstrate.ts',
    'infer.ts',
    'spans.ts',
    'intent.ts',
    'transfer.ts',
    'writing.ts',
    'briefs.ts',
    'types.ts',
    'guide.ts',
    'quick.ts',
  ],
  { cwd, stdio: 'inherit' },
)
execFileSync(process.execPath, ['guide.js'], { cwd })
execFileSync(process.execPath, ['quick.js'], { cwd })
const result = execFileSync(process.execPath, ['publishing.js'], { cwd, encoding: 'utf8' })
console.log(result)
writeFileSync('evidence/consumer.json', JSON.stringify(JSON.parse(result), null, 2))

writeFileSync(cwd + '/theme.css', '/* #123456 */\r\n:root { --ink: #123456; }\r\n')
writeFileSync(
  cwd + '/save.mjs',
  `import {openStylesheet} from './stylesheet.js'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read=()=>readFileSync('theme.css','utf8')
const original=read()
const {editor,host}=openStylesheet('theme.css')
const {key}=host.tools.propose([editor.edit('css.ink','#fedcba')])
host.review(key)
assert.equal(read(),original)
host.accept(key)
const saved=read()
assert.equal(saved,original.replace('--ink: #123456','--ink: #fedcba'))
assert.equal(openStylesheet('theme.css').editor.read('css.ink'),'#fedcba')
editor.undo()
assert.equal(read(),original)
editor.redo()
assert.equal(read(),saved)
const other=host.tools.propose([editor.edit('css.ink','#bbbbbb')])
writeFileSync('theme.css',saved+'/* external */')
assert.throws(()=>host.accept(other.key),/File conflict/)
assert.equal(read(),saved+'/* external */')
assert.equal(editor.revision,3)
console.log(JSON.stringify({original,saved,external:read(),decision:host.tools.decision(other.key),revision:editor.revision}))
`,
)
const storage = execFileSync(process.execPath, ['save.mjs'], { cwd, encoding: 'utf8' })
writeFileSync('evidence/storage.json', JSON.stringify(JSON.parse(storage), null, 2))
console.log('Offline stylesheet consumer passed', storage)

copyFileSync('tests/remote-consumer.mjs', cwd + '/remote-consumer.mjs')
const remote = execFileSync(process.execPath, ['remote-consumer.mjs'], {
  cwd,
  encoding: 'utf8',
  timeout: 15000,
})
writeFileSync('evidence/autosave.json', JSON.stringify(JSON.parse(remote), null, 2))
console.log('Remote consumer passed', remote)

copyFileSync('tests/room-consumer.mjs', cwd + '/room-consumer.mjs')
const shared = execFileSync(process.execPath, ['room-consumer.mjs'], {
  cwd,
  encoding: 'utf8',
  timeout: 15000,
})
writeFileSync('evidence/collaboration.json', JSON.stringify(JSON.parse(shared), null, 2))
console.log('Shared editor consumer passed', shared)

copyFileSync('tests/history-consumer.mjs', cwd + '/history-consumer.mjs')
const phases = ['create', 'undo', 'redo', 'race', 'external'].map((phase) =>
  JSON.parse(
    execFileSync(process.execPath, ['--experimental-sqlite', 'history-consumer.mjs', phase], {
      cwd,
      encoding: 'utf8',
      timeout: 15000,
    }),
  ),
)
writeFileSync('evidence/history.json', JSON.stringify(phases, null, 2))
console.log(
  'Cross-process history passed',
  phases.map((p) => p.phase),
)

execFileSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `
  import { notices } from './relocate.js'
  const {editor,host}=notices('Pine Gate 18:30','Pine Gate 18:00')
  const t=host.tools
  host.accept(t.proposeAction('relocate',{gate:'Lake Gate', time:'19:15'},t.inspectAction('relocate').targets).key)
  if(editor.snapshot('crew').state.text!=='Lake Gate 18:00'||editor.snapshot('guests').state.text!=='Lake Gate 19:15')throw Error('Relocation failed')
`,
  ],
  { cwd },
)
console.log('Two-page consumer passed')
const nodeTypes = JSON.parse(readFileSync('node_modules/@types/node/package.json')).version
const mcpVersion = JSON.parse(
  readFileSync('node_modules/@modelcontextprotocol/sdk/package.json'),
).version
execFileSync(
  'npm',
  [
    'install',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '@modelcontextprotocol/sdk@' + mcpVersion,
    '@types/node@' + nodeTypes,
  ],
  { cwd },
)
writeFileSync(
  cwd + '/host.ts',
  `
import {serve} from 'editor-sdk/mcp'
import {notices} from './relocate.js'
const {host}=notices('Pine Gate 18:30','Pine Gate 18:00')
await serve(host, review=>{
  if(review.changes.length!==3)throw Error('Expected complete review')
  review.reject()
})
`,
)
execFileSync(
  process.cwd() + '/node_modules/.bin/tsc',
  [
    '--module',
    'nodenext',
    '--strict',
    '--target',
    'es2022',
    '--lib',
    'es2022',
    '--types',
    'node',
    'host.ts',
  ],
  { cwd, stdio: 'inherit' },
)
execFileSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
const client=new Client({name:'consumer',version:'1'})
await client.connect(new StdioClientTransport({command:process.execPath,args:['host.js']}))
try {
 const request=async(name,args)=>JSON.parse((await client.callTool({name,arguments:args})).content[0].text)
 const {actions:[{ref}]}=await request('editor_actions',{})
 const result=await request('editor_propose',{ref,input:{gate:'Lake Gate',time:'19:15'}})
 if(result.status!=='rejected') throw Error('Expected host rejection')
}finally{await client.close()}
`,
  ],
  { cwd, timeout: 15000 },
)
console.log('MCP stdio consumer passed')

const report = execFileSync(process.execPath, ['report.js'], { cwd, encoding: 'utf8' })
writeFileSync('evidence/report.json', JSON.stringify(JSON.parse(report), null, 2))
console.log('Report consumer passed')

const demonstration = execFileSync(process.execPath, ['demonstrate.js'], { cwd, encoding: 'utf8' })
writeFileSync('evidence/demonstration.json', JSON.stringify(JSON.parse(demonstration), null, 2))
console.log('Demonstration and contract consumer passed')

const inferred = execFileSync(process.execPath, ['infer.js'], { cwd, encoding: 'utf8' })
writeFileSync('evidence/inference.json', JSON.stringify(JSON.parse(inferred), null, 2))
console.log('Inference consumer passed')

const spans = execFileSync(process.execPath, ['spans.js'], { cwd, encoding: 'utf8' })
writeFileSync('evidence/spans.json', JSON.stringify(JSON.parse(spans), null, 2))
console.log('Cross-structure consumer passed')

const intent = execFileSync(process.execPath, ['intent.js'], { cwd, encoding: 'utf8' })
writeFileSync('evidence/intent.json', JSON.stringify(JSON.parse(intent), null, 2))
console.log('Graph intent consumer passed')

const transfer = execFileSync(process.execPath, ['transfer.js'], { cwd, encoding: 'utf8' })
const writing = execFileSync(process.execPath, ['writing.js'], { cwd, encoding: 'utf8' })
const briefs = execFileSync(process.execPath, ['briefs.js'], { cwd, encoding: 'utf8' })
writeFileSync('evidence/transfer.json', JSON.stringify(JSON.parse(transfer), null, 2))
writeFileSync('evidence/writing.json', JSON.stringify(JSON.parse(writing), null, 2))
writeFileSync('evidence/briefs.json', JSON.stringify(JSON.parse(briefs), null, 2))
console.log('Cross-task consumer passed')
