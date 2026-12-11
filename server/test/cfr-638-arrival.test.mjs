import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp, writeFile, readFile, chmod, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkTurns, arrive, testTarget} from '../scripts/cfr-638-arrival.mjs';

const id=randomUUID(), marker=randomUUID();
function fixture() {
  const mapping={};
  let parent=null;
  for(const x of ['A','B']) {
    for(const role of ['user','assistant']) {
      const key=randomUUID();
      const text=role==='user' ?
        `CoMind CFR-638 test ${marker} ${x}. Reply only with ACK-${x}. Do not use tools or save a memory.` : 'ACK-'+x;
      mapping[key]={id:key,parent,children:[],message:{id:randomUUID(),author:{role},
        create_time:1700000000+Object.keys(mapping).length,status:'finished_successfully',
        content:{content_type:'text',parts:[text]}}};
      if(parent) mapping[parent].children.push(key);
      parent=key;
    }
  }
  return {id,current_node:parent,mapping};
}
test('exact active path with four distinct turns',()=>{
  assert.match(checkTurns(fixture(),id,marker),/^[a-f0-9]{64}$/);
});
for(const [name,change] of Object.entries({
  altered:v=>v.mapping[v.current_node].message.content.parts[0]+=' ',
  partial:v=>v.mapping[v.current_node].message.status='in_progress',
  branch:v=>v.current_node=v.mapping[v.current_node].parent,
  duplicate:v=>v.mapping[v.current_node].message.id=Object.values(v.mapping)[0].message.id,
  unrelated:v=>v.id=randomUUID(),
  hidden:v=>v.mapping[v.current_node].message.metadata={is_visually_hidden_from_conversation:true}
})) test('reject '+name,()=>{
  const v=fixture(); change(v); assert.throws(()=>checkTurns(v,id,marker));
});
test('Test host, role and TLS boundary',()=>{
  const uri='postgres://tester@db.sbgfuanxiqepcoboxzcl.supabase.co/postgres?sslmode=verify-full';
  testTarget(uri);
  for(const url of [uri+'&host=other',uri.replace('db.','other.'),uri.replace('tester','postgres'),uri.replace('verify-full','disable')])
    assert.throws(()=>testTarget(url));
});
test('private ZIP arrival, checksum, interrupted consumer, replay and duplicate rejection',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'cfr-test-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const file=join(cwd,'test.zip');
  const cfg={file,id,marker,sha:createHash('sha256').update('').digest('hex')};
  assert.equal((await arrive(cfg)).state,'awaiting_export');
  async function pack(values) {
    await writeFile(join(cwd,'conversations.json'),JSON.stringify(values));
    execFileSync('zip',['-q','test.zip','conversations.json'],{cwd});
    await chmod(file,0o600);
    return createHash('sha256').update(await readFile(file)).digest('hex');
  }
  const v=fixture();
  const sha=await pack([v]);
  let calls=0;
  const consumer=async (path,thread,hash)=>{
    assert.equal(thread,id); assert.equal(hash,checkTurns(v,id,marker));
    assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'),sha);
    if (++calls===1) throw Error('synthetic interruption');
    return {state:'synthetic'};
  };
  await assert.rejects(arrive(cfg,consumer));
  cfg.sha=sha;
  assert.equal((await arrive(cfg)).state,'export_verified');
  await assert.rejects(arrive(cfg,consumer),/synthetic interruption/);
  assert.equal((await arrive(cfg,consumer)).state,'synthetic');
  cfg.sha=await pack([v,v]);
  await assert.rejects(arrive(cfg,consumer));
  assert.equal(calls,2);
});
