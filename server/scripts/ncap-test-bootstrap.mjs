// Run only with the isolated PostgreSQL harness. No provider key or network.
import assert from 'node:assert/strict';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
assert.equal(url.pathname, '/comind_ci');
assert.equal(url.search, '');
const fixture = new pg.Client({ connectionString: url.href });
await fixture.connect();
let app;
try {
  const { rows } = await fixture.query(`
    SELECT f.proposal_id, s.binding_id, b.conversation_id, b.project_id, j.org_id,
           s.api_organization_id,s.api_project_id
    FROM public.ncap_ci_fixture f JOIN comind.cm_ncap_test_control s USING(proposal_id)
    JOIN comind.cm_budget_authority_binding b USING(binding_id)
    JOIN comind.cm_project j ON j.project_id=b.project_id WHERE f.name='delegate-bootstrap'`);
  assert.equal(rows.length, 1);
  const s = rows[0];
  const revision = process.env.NCAP_TEST_REVISION;
  assert.match(revision, /^[0-9a-f]{40}$/);
  Object.assign(process.env, {
    NODE_ENV: 'test', ASSISTANT_PROVIDER: 'openai', ASSISTANT_QUALITY_GATE: 'disabled',
    OPENAI_API_KEY: 'synthetic-no-provider', OPENAI_MODEL: 'gpt-6-luna',
    OPENAI_MAX_OUTPUT_TOKENS: '64', OPENAI_REASONING_EFFORT: 'none', OPENAI_MAX_RETRIES: '0',
    OPENAI_PAID_API_BINDING_ID: s.binding_id, OPENAI_PAID_API_PROPOSAL_ID: s.proposal_id,
    NCAP_TEST_ADMISSION: 'single', NCAP_TEST_CONVERSATION_ID: s.conversation_id,
    NCAP_TEST_PROJECT_ID: s.api_project_id, NCAP_TEST_ORGANIZATION_ID: s.api_organization_id,
  });
  const events = [];
  globalThis.fetch = async (input, init) => {
    events.push('transport');
    const request = new Request(input, init);
    assert.equal(request.url, 'https://api.openai.com/v1/responses');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.get('OpenAI-Project'), s.api_project_id);
    assert.equal(request.headers.get('OpenAI-Organization'), s.api_organization_id);
    const body = await request.json();
    assert.deepEqual(body.input, [{role:'user',content:'Reply with the word READY.'}]);
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 64);
    return Response.json({
      id:'resp-synthetic-ncap-bootstrap', model:body.model, status:'completed', object:'response',
      output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'READY',annotations:[]}]}],
      output_text:'READY', usage:{input_tokens:12,output_tokens:5,total_tokens:17},
    });
  };

  const { bindSingleTest } = await import('../dist/providers/ncap-test-bootstrap.js');
  const scope = {proposalId:s.proposal_id,bindingId:s.binding_id,conversationId:s.conversation_id,
    apiProjectId:s.api_project_id,apiOrganizationId:s.api_organization_id,revision};
  const envelope = {provider:'openai',requested_model:'gpt-6-luna',execution_role:'root',
    processing_mode:'standard',attempt_number:1,max_retries:0};
  const check = (overrides = {}) => bindSingleTest(fixture.query.bind(fixture),
    {...scope,...overrides}).fundingPreflight.checkFunding(envelope);
  await check();
  for (const mismatch of [{revision:'b'.repeat(40)}, {bindingId:crypto.randomUUID()},
    {conversationId:crypto.randomUUID()}, {apiProjectId:'other'}, {apiOrganizationId:'other'}]) {
    await assert.rejects(check(mismatch), /funding is unavailable/);
  }
  for (const denial of [
    'DELETE FROM comind.cm_ncap_test_proposal_approver',
    'UPDATE comind.cm_ncap_test_proposal_approver SET revoked_at=clock_timestamp()',
    "UPDATE comind.cm_ncap_test_proposal_approver SET granted_at=now()-interval '30 minutes', expires_at=now()-interval '1 second'",
    "UPDATE comind.cm_ncap_test_control SET state='paused'",
    "UPDATE comind.cm_ncap_test_control SET funding_kind='grant'",
  ]) {
    await fixture.query('BEGIN');
    try {
      const change = await fixture.query(denial + ' WHERE proposal_id=$1', [s.proposal_id]);
      assert.equal(change.rowCount, 1);
      await assert.rejects(check(), /funding is unavailable/);
    } finally { await fixture.query('ROLLBACK'); }
  }
  assert.deepEqual(events, []);
  console.log('NCAP configured funding denied missing, expired, revoked, paused and mismatched authority');

  await fixture.query("INSERT INTO comind.cm_message(conv_id,role,content) VALUES ($1,'user',$2)",
    [s.conversation_id, 'Reply with the word READY.']);
  const { buildApp } = await import('../dist/app.js');
  const { query } = await import('../dist/db.js');
  // This harness installs FinOps, not the optional PM RuleBook catalog.
  // Supply only synthetic governance results. Use real SQL for all funding,
  // claims, messages, reservations, dispatch, settlement and replay.
  const routeQuery = async (sql, args) => {
    if (sql.includes('resolve_conversation_execution_governance')) {
      assert.equal(args[1], s.conversation_id);
      const tenant = 'org:' + s.org_id, project = 'project:' + s.project_id;
      return {rows:[{governance:{
        conversation_id:s.conversation_id, asset_key:'conversation:' + s.conversation_id,
        classification_key:'INTERNAL', classification_rank:10, purpose:'assistant-response',
        tenant_key:tenant, project_scope_key:project, source_tenant:tenant, target_tenant:tenant,
        source_project:project, target_project:project, destination_key:'OPENAI-API',
        human_approved:true, egress_review_state:'approved', egress_reviewed_at:new Date().toISOString(),
        egress_review_expires_at:new Date(Date.now()+60000).toISOString(),
      }}]};
    }
    if (sql.includes('governance_preflight')) {
      events.push(args[0]);
      return {rows:[{decision:{control_key:args[0],decision:'allow',reason_code:'SYNTHETIC',reason:'CI fixture'}}]};
    }
    if (sql.includes('cm_ncap_test_approver_is_eligible')) events.push('funding');
    if (sql.includes('cm_ncap_admit_test_request')) events.push('admit');
    if (sql.includes('cm_ncap_claim_test_dispatch')) events.push('fence');
    return query(sql,args);
  };
  app = await buildApp({query:routeQuery, checkpointingEnabled:false});
  const post = () => app.inject({method:'POST',url:'/api/conversations/'+s.conversation_id+'/assistant-response'});
  const first = await post();
  assert.equal(first.statusCode,201,first.body);
  assert.equal(first.json().content,'READY');
  const replay = await post();
  assert.equal(replay.statusCode,200);
  assert.equal(replay.json().msg_id,first.json().msg_id);
  assert.deepEqual(events,['DRULE-C11','DRULE-C17','DRULE-C13','funding','admit','funding','fence','transport']);
  const settle = () => fixture.query('SELECT * FROM comind.cm_ncap_recover_test_settlements($1,1)',[s.proposal_id]);
  const receipt = await settle();
  assert.equal(receipt.rowCount,1);
  assert.ok(receipt.rows[0].receipt_id);
  assert.equal((await settle()).rowCount,0);
  const readback = await fixture.query(`SELECT c.state, r.receipt_id, r.request_count::int AS calls,
      r.retry_count::int AS retries, r.provider_event_id
    FROM comind.cm_ncap_test_claim c JOIN comind.cm_api_cost_receipt r USING(execution_id)
    WHERE c.proposal_id=$1`,[s.proposal_id]);
  assert.deepEqual(readback.rows,[{state:'reconciled',receipt_id:receipt.rows[0].receipt_id,
    calls:1,retries:0,provider_event_id:'resp-synthetic-ncap-bootstrap'}]);
  console.log('NCAP configured HTTP 201/200 same ID, two funding checks, one synthetic dispatch, one receipt, zero retries');
} finally {
  try { await app?.close(); } finally { await fixture.end(); }
}
