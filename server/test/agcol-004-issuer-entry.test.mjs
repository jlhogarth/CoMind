import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const script=fileURLToPath(new URL('../scripts/issue-private-draft.mjs', import.meta.url))
const read=name=>readFileSync(new URL('../../db/operations/agcol004/continuity/forge/'+name,import.meta.url))
test('independent issuer denies historical qualification without opening a database',()=>{
  const envelope={message:read('qualification.json').toString('base64'),
    signature:Buffer.from(read('qualification.hex').toString().trim(),'hex').toString('base64')}
  const input=JSON.stringify({task:crypto.randomUUID(),clearance:crypto.randomUUID(),qualification:envelope})
  const run=spawnSync(process.execPath,[script],{input,encoding:'utf8',env:{PATH:process.env.PATH}})
  assert.equal(run.status,1)
  assert.match(run.stderr,/stopped at qualification/)
  assert.equal(run.stdout,'')
  assert.ok(!run.stderr.includes(envelope.signature))
})
