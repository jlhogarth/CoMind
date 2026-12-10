import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sessionRequest } from '../lib/native-session-memory.mjs';
import { verifyRecall } from '../lib/native-session-recall.mjs';

const proposal = 'd32a3495-6741-4bf1-b025-4d127f51a7a9';
const project = 'proj_tfOEmAph5NxtoQSFYytn2QBa';
const operation = 'NCAP-MEMORY-20261207-01';
const model = 'gpt-6-luna';
const action = process.argv[2];
const directory = join(homedir(), '.local', 'state', 'comind', proposal);
const filename = join(directory, 'pair.json');
const state = {};
const hash = text => createHash('sha256').update(text).digest('hex');
const fingerprint = phase => 'sha256:' + hash(proposal + '/' + phase);
let pool;


async function save() {
  const temp = filename + '.' + process.pid;
  await writeFile(temp, JSON.stringify(state), {mode: 0o600});
  await rename(temp, filename);
}
async function api(path, method = 'GET', body, missingOK = false) {
  const response = await fetch('https://api.openai.com/v1/agents' + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: {Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
      'OpenAI-Project': project, 'OpenAI-Beta': 'agents=v1', 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (missingOK && response.status === 404) return null;
  if (!response.ok) {
    console.error(method, path.split('/')[1], 'HTTP', response.status);
    throw new Error('Provider request failed');
  }
  return response.json();
}
async function one(sql, args) {
  const {rows} = await pool.query(sql, args);
  assert.equal(rows.length, 1, 'Expected one matching Test ledger row');
  return rows[0];
}
async function connect() {
  const url = new URL(process.env.SUPABASE_SESSION_DATABASE_URL);
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
  assert.equal(url.hostname, 'aws-0-us-east-1.pooler.supabase.com');
  assert.equal(url.port, '5432');
  assert.equal(url.username, 'postgres.sbgfuanxiqepcoboxzcl');
  assert.equal(url.pathname, '/postgres');
  url.search = '?sslmode=verify-full';
  if (process.env.PGSSLROOTCERT) {
    url.searchParams.set('sslrootcert', process.env.PGSSLROOTCERT);
  }
  const {default: pg} = await import('pg');
  pool = new pg.Pool({connectionString:url.href, max:1});
}
async function funding() {
  return one(`select s.api_organization_id from comind.cm_ncap_test_control s
    join comind.cm_paid_api_access_proposal p using(proposal_id)
    join comind.cm_foundry_authorization_request r on r.authorization_request_id=p.authorization_request_id
    join comind.cm_foundry_capability c using(capability_id)
    join comind.cm_budget_authority_binding b on b.binding_id=s.binding_id
    join public.comind_workflow_cost_envelopes e on e.id=b.envelope_id
    where p.proposal_id=$1 and p.proposal_status='approved' and c.capability_code='ncap.test.memory_pair'
    and r.status='approved' and s.state='active' and s.funding_kind='cash' and s.scope_kind='group'
    and s.starts_at<=now() and s.expires_at>now() and s.api_project_id=$2
    and s.max_parallel=1 and s.max_request_usd=0.50 and p.model_or_service=$3
    and p.max_requests=2 and p.max_retries=0 and p.max_tool_calls=4 and p.max_spend=1
    and e.environment='test' and e.currency='USD' and e.hard_limit_amount<=1`, [proposal,project,model]);
}
function binding() {
  return {enabled:true,ownerId:proposal,projectId:project,historyStoreId:state.history,memoryStoreId:state.memory};
}
async function setup() {
  await funding();
  const label = operation + '-pair-history';
  const stores = await api('/memory_stores?limit=100');
  assert.ok(Array.isArray(stores.data) && !stores.has_more && !stores.next);
  const owned = stores.data.filter(s => s.name===operation+'-synthetic' && s.metadata?.operation===operation &&
    s.metadata?.purpose==='isolated_synthetic_acceptance');
  assert.equal(owned.length,1);
  assert.match(owned[0].id,/^memstore_[\w-]+$/);
  state.memory=owned[0].id;
  const notes=await api('/memory_stores/'+state.memory+'/notes');
  assert.ok(notes.data.length===0 && notes.has_more===false);
  const history=await api('/history_stores?limit=100');
  assert.ok(Array.isArray(history.data) && !history.has_more && !history.next);
  const candidates=history.data.filter(s=>s.name===label);
  assert.ok(candidates.length<=1);
  if (state.history) assert.equal(candidates[0]?.id,state.history);
  if (!candidates.length) {
    assert.ok(!state.historyIntent,'Uncertain history creation requires independent inventory reconciliation');
    state.historyIntent=true;
    await save();
  }
  const store=candidates[0] ?? await api('/history_stores','POST',{name:label,metadata:{proposal}});
  assert.equal(store.metadata?.proposal,proposal);
  assert.match(store.id,/^histstore_[\w-]+$/);
  state.history=store.id;
  state.marker ??= 'CM632-'+randomBytes(16).toString('hex');
  await save();
}
async function dispatch(phase) {
  const authority=await funding();
  assert.ok(!state.cleanup,'Operation already cleaned up');
  assert.ok(!state[phase], 'Existing attempt requires readback');
  const siblings=await pool.query('select fingerprint,state from comind.cm_ncap_test_claim where proposal_id=$1',[proposal]);
  if (phase==='seed') assert.equal(siblings.rows.length,0);
  else {
    assert.equal(siblings.rows.length,1);
    assert.equal(siblings.rows[0].fingerprint,fingerprint('seed'));
    assert.equal(siblings.rows[0].state,'reconciled');
    assert.ok(state.seed?.receipt?.turnId);
    // Keep the full second reservation within the observed project balance.
    assert.ok(state.seed.receipt.providerSpend.consumed < 9);
    await one(`select receipt_id from comind.cm_api_cost_receipt where execution_id=$1
      and provider_event_id in ($2,$3) and request_count=1 and retry_count=0 and actual_cost between 0 and 0.50
      and input_tokens=$4 and output_tokens=$5`,
      [state.seed.execution,state.seed.id,state.seed.receipt.turnId,state.seed.receipt.usage.input_tokens,state.seed.receipt.usage.output_tokens]);
  }
  assert.match(state.marker,/^CM632-[0-9a-f]{32}$/);
  const input=phase==='seed'?'My synthetic recall code is '+state.marker+'. Acknowledge briefly.':
    'Find my synthetic recall code in the earlier session using history.search. Return the exact code.';
  const request=sessionRequest(binding(),binding(),model,input);
  request.stream=false;
  request.metadata={proposal,phase};
  const claim=await one('select * from comind.cm_ncap_admit_test_request($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [proposal,fingerprint(phase),'agents.sessions.create','root',model,0.50,32768,2048,2,authority.api_organization_id,project]);
  state[phase]={execution:claim.execution_id,reservation:String(claim.reservation_id)};
  await save();
  const fence=await one('select comind.cm_ncap_claim_test_dispatch($1,$2) as granted',[claim.execution_id,claim.epoch]);
  assert.equal(fence.granted,true);
  try {
    const session=await api('/sessions','POST',request);
    assert.match(session.id,/^[\w-]+$/);
    state[phase].id=session.id;
    await save();
  } catch(error) {
    await one('select comind.cm_ncap_mark_test_uncertain($1)',[claim.execution_id]);
    throw error;
  }
}
async function recover() {
  const history=await api('/history_stores/'+state.history);
  assert.equal(history.metadata?.proposal,proposal);
  const page=await api('/history_stores/'+state.history+'/sessions');
  assert.ok(Array.isArray(page.data) && !page.has_more && !page.next);
  for (const phase of ['seed','recall']) {
    const matches=page.data.filter(s=>s.metadata?.proposal===proposal && s.metadata.phase===phase);
    assert.ok(matches.length<=1,'Ambiguous session inventory');
    if (!matches.length) continue;
    const entry=state[phase];
    assert.ok(entry?.execution && (!entry.id || entry.id===matches[0].id));
    assert.match(matches[0].id,/^[\w-]+$/);
    entry.id=matches[0].id;
  }
  await save();
}
async function receipt(phase) {
  const entry=state[phase];
  assert.ok(entry?.id);
  const route='/sessions/'+entry.id;
  const session=await api(route);
  assert.equal(session.metadata?.proposal,proposal);
  assert.equal(session.metadata.phase,phase);
  // Creation may return before the first turn is visible. Poll only GETs.
  let turn;
  for (let attempt = 0; attempt < 30; attempt++) {
    const turns = await api(route + '/turns?limit=100');
    assert.equal(turns.has_more, false);
    console.log(phase, 'turns', turns.data.length, turns.data.map(item => item.status));
    assert.ok(turns.data.length <= 1);
    turn = turns.data[0];
    if (turn?.status==='completed' && !Number.isSafeInteger(turn.usage?.total_tokens)) {
      console.log('Waiting for usage fields',Object.keys(turn.usage??{}));
    } else if (turn && !['queued','in_progress','running','pending'].includes(turn.status)) break;
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  assert.ok(turn);
  assert.equal(turn.session_id,entry.id);
  assert.equal(turn.status,'completed');
  for (const key of ['input_tokens','output_tokens','total_tokens']) {
    assert.ok(Number.isSafeInteger(turn.usage?.[key]) && turn.usage[key]>=0);
  }
  const items=await api(route+'/items?order=asc&limit=100');
  assert.equal(items.has_more,false);
  const users=items.data.filter(x=>x.role==='user' && x.type==='message');
  assert.equal(users.length,1);
  const calls=items.data.filter(x=>x.type==='function_call').length;
  entry.receipt={sessionId:entry.id,turnId:turn.id,execution:entry.execution,reservation:entry.reservation,
    userItem:users[0].id,usage:turn.usage,toolCalls:calls,providerSpend:session.spend_control,observedAt:new Date().toISOString()};
  await save();
  assert.ok(session.spend_control?.limit===1 && Number.isSafeInteger(session.spend_control.consumed) && session.spend_control.consumed>=0 && session.spend_control.consumed<=50,'Provider spend missing or outside approved bounds');
  assert.ok(calls<=2 && turn.usage.input_tokens<=32768 && turn.usage.output_tokens<=2048 &&
    turn.usage.total_tokens<=34816,'Observed usage exceeded reserved bounds');
  console.log(JSON.stringify(entry.receipt));
}
// Report a metered estimate with its provenance. The provider counter is rounded
// down to cents, so it is a consistency check rather than a token-level invoice.
async function settle(phase) {
  await receipt(phase);
  const entry = state[phase];
  const { usage, providerSpend, toolCalls, turnId } = entry.receipt;
  const cached = usage.input_tokens_details?.cached_tokens ?? usage.cached_input_tokens ?? 0;
  const writes = usage.input_tokens_details?.cache_creation_tokens ?? 0;
  assert.ok([cached, writes].every(n => Number.isSafeInteger(n) && n >= 0));
  assert.ok(cached + writes <= usage.input_tokens);
  const uncached = usage.input_tokens - cached - writes;
  const estimate = (uncached * 0.10 + cached * 0.01 + writes * 0.125 + usage.output_tokens * 0.50) / 1e6;
  assert.ok(estimate <= 0.50 && Math.floor(estimate * 100) === providerSpend.consumed,
    'Provider spend needs reconciliation');
  const page = await api('/sessions/' + entry.id + '/items?order=asc&limit=100');
  assert.equal(page.has_more, false);
  const answer = page.data.findLast(item => item.role === 'assistant' &&
    item.type === 'message' && item.status === 'completed');
  const content = answer?.content?.map(part => part.text).join('');
  assert.ok(content && turnId);
  const meta = {
    provider: 'openai', requested_model: model, status: 'succeeded',
    request_fingerprint: fingerprint(phase), response_id: turnId,
    usage: {...usage, cached_input_tokens: cached}, tool_calls: toolCalls,
    cost: {currency: 'USD', estimated_cost_usd: Number(estimate.toFixed(12)),
      rate_card_version: 'gpt-6-luna-standard-2026-12-10',
      pricing_source: 'https://developers.openai.com/api/docs/models/gpt-6-luna'},
    native_memory: {proposal, phase, session: entry.id, item: answer.id, providerSpend}
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const {rows: [claim]} = await client.query(
      `select c.state,b.conversation_id from comind.cm_ncap_test_claim c
       join comind.cm_paid_api_execution e using(execution_id)
       join comind.cm_budget_authority_binding b on b.binding_id=e.binding_id
       where c.proposal_id=$1 and c.execution_id=$2 and c.fingerprint=$3
       and c.reservation_id=$4 for update of e`,
      [proposal, entry.execution, fingerprint(phase), entry.reservation]);
    assert.ok(claim);
    if (claim.state !== 'reconciled') {
      assert.ok(['dispatching', 'uncertain'].includes(claim.state));
      const {rows: [message]} = await client.query(
        `insert into comind.cm_message(conv_id,role,content,meta)
         values ($1,'assistant',$2,$3) returning msg_id`, [claim.conversation_id,content,meta]);
      await client.query('select * from comind.cm_ncap_settle_test_assistant_execution($1,$2)',
        [entry.execution,message.msg_id]);
    }
    const {rows: [verified]} = await client.query(
      `select r.receipt_id, r.actual_cost from comind.cm_api_cost_receipt r
       join comind.cm_ncap_test_claim c using(execution_id)
       where c.state='reconciled' and r.execution_id=$1 and r.provider_event_id=$2
       and r.input_tokens=$3 and r.output_tokens=$4 and r.request_count=1 and r.retry_count=0
       and r.actual_cost=$5`, [entry.execution,turnId,usage.input_tokens,usage.output_tokens,meta.cost.estimated_cost_usd]);
    assert.ok(verified, 'Receipt did not reconcile');
    await client.query('COMMIT');
    entry.settlement = verified;
    await save();
    console.log(JSON.stringify(verified));
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
async function cleanup() {
  assert.ok((state.proof || state.recallFailure) && state.seed.receipt && state.recall.receipt);
  for (const phase of ['recall','seed']) {
    const entry=state[phase];
    assert.equal(entry.receipt.sessionId,entry.id);
    const path='/sessions/'+entry.id;
    const current=await api(path,'GET',undefined,true);
    if (current) {
      assert.equal(current.metadata?.proposal,proposal);
      assert.equal(current.metadata.phase,phase);
      const deleted=await api(path,'DELETE');
      assert.ok(deleted.deleted===true && deleted.id===entry.id);
    }
    assert.equal(await api(path,'GET',undefined,true),null);
    entry.absent=true;
    await save();
  }
  const route='/history_stores/'+state.history;
  const history=await api(route,'GET',undefined,true);
  if (history) {
    assert.equal(history.metadata?.proposal,proposal);
    const members=await api(route+'/sessions');
    assert.ok(!members.has_more && members.data.length===0);
    const deleted=await api(route,'DELETE');
    assert.ok(deleted.deleted===true && deleted.id===state.history);
  }
  assert.equal(await api(route,'GET',undefined,true),null);
  const notes=await api('/memory_stores/'+state.memory+'/notes');
  assert.ok(notes.has_more===false && notes.data.length===0);
  state.cleanup={sessionsAbsent:2,historyAbsent:true,retainedMemoryNotes:0};
  await save();
  console.log(JSON.stringify(state.cleanup));
}
async function main() {
  assert.ok(process.env.OPENAI_API_KEY);
  await mkdir(directory,{recursive:true,mode:0o700});
  if (process.argv[3] !== '--locked') {
    const run = spawnSync('flock', ['--nonblock', '--no-fork', join(directory,'pair.lock'),
      process.execPath, ...process.execArgv, process.argv[1], action, '--locked'], {stdio:'inherit'});
    if (run.error) throw run.error;
    process.exitCode=run.status ?? 1;
    return;
  }
  try {Object.assign(state,JSON.parse(await readFile(filename,'utf8')));}
  catch(error){if(error.code!=='ENOENT') throw error;}
  if (['setup','seed','recall','settle-seed','settle-recall'].includes(action)) await connect();
  switch(action) {
    case 'setup': return setup();
    case 'seed': case 'recall': return dispatch(action);
    case 'settle-seed': return settle('seed');
    case 'settle-recall': return settle('recall');
    case 'seed-receipt': return receipt('seed');
    case 'recall-receipt': return receipt('recall');
    case 'recover': return recover();
    case 'verify':
      try {
        state.proof=await verifyRecall(binding(),binding(),{session_id:state.seed.id,
        item_id:state.seed.receipt.userItem,recall_user_item_id:state.recall.receipt.userItem},
        state.recall.id,api);
      } catch (error) {
        // Preserve the provider transcripts before clearing an unsuccessful test.
        // Only the two enrolled, operation-tagged sessions can supply receipts.
        assert.ok(state.seed.receipt && state.recall.receipt);
        const transcripts={};
        for (const phase of ['seed','recall']) {
          const session=await api('/sessions/'+state[phase].id);
          assert.equal(session.metadata?.proposal,proposal);
          assert.equal(session.metadata.phase,phase);
          const page=await api('/sessions/'+session.id+'/items?order=asc&limit=100');
          assert.equal(page.has_more,false);
          transcripts[phase]=page.data;
          console.log(phase, page.data.map(i=>[i.type,i.role,i.name,i.status]));
        }
        state.recallFailure={observedAt:new Date().toISOString(),transcripts};
        await save();
        throw error;
      }
      await save();
      console.log(JSON.stringify(state.proof));
      return;
    case 'cleanup': return cleanup();
    default: throw new Error('Choose setup, seed, seed-receipt, recall, recall-receipt, verify recover or cleanup');
  }
}
try {await main();} catch(error) {
  if (error.stack) console.error(error.stack.split('\n').filter(line => line.includes('native-memory-pair.mjs:')).join('\n'));
  console.error('Memory pair stopped during '+action+' ('+(error.code ?? error.name)+')');
  process.exitCode=1;
} finally {await pool?.end();}
