import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile, rm, access } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { acquirePublicMetadata, authorizePublicDispatch, reuseCapturedResearchMetadata, PUBLIC_QUESTION } from '../src/research-department/public-acquisition.mjs';

const sessionKey = 'RDEP-001-CROSSREF-20261130-NEW-SOURCE-CACHED';
const doi = '10.62973/24-032r1';
const projectId = 'ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const phase = process.argv[2];
if (!['interrupt','resume','worker'].includes(phase)) throw new Error('RDEP_PHASE_DENIED');
const { pool, scopedQuery, event } = openRdepHostedTestContext();
const emit = data => process.stdout.write(JSON.stringify(data) + '\n');
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
async function cacheLiveResponse(dir) {
  const profile = await scopedQuery('SELECT id,endpoint,mode,authorization_state,incremental_cost_usd,paid_fallback,free_entitlement_verified,terms_evidence_url,entitlement_evidence_url,verified_at,review_due_at FROM comind.cm_research_providers WHERE id=$1',['crossref']);
  assert.equal(profile.rows.length,1);
  const url=authorizePublicDispatch({classification:'public',question:PUBLIC_QUESTION},profile.rows[0],new Date(),2);
  let response,requests=0;
  for(let attempt=0;attempt<2;attempt++) {
    requests++;
    response=await fetch(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)});
    if(response.status!==429)break;
    if(attempt===1)throw new Error('PROVIDER_RATE_LIMITED');
    const retry=response.headers.get('retry-after');
    const seconds=Number(retry);
    const delay=retry && !Number.isNaN(seconds) ? seconds*1000 : retry ? Date.parse(retry)-Date.now() : 1000;
    if(!Number.isFinite(delay)||delay>30000)throw new Error('PROVIDER_RATE_LIMITED');
    await new Promise(resolve=>setTimeout(resolve,Math.max(delay,1000)));
  }
  if(!response.ok)throw new Error('PROVIDER_UNAVAILABLE');
  const received=await response.json();
  if(received?.message?.items?.[2]?.DOI?.toLowerCase()!==doi)throw new Error('PROVIDER_RESULT_CHANGED');
  // Retain only the approved bibliographic fields, even if a provider ignores select.
  const body={message:{items:received.message.items.slice(0,3).map(item=>{
    if(typeof item.DOI!=='string'||item.DOI.length>300||typeof item.title?.[0]!=='string'
        ||item.title[0].length>500||typeof item.publisher!=='string'||item.publisher.length>500)
      throw new Error('INVALID_PROVIDER_METADATA');
    return {DOI:item.DOI,title:[item.title[0]],publisher:item.publisher,type:item.type};
  })}};
  const raw=JSON.stringify({url:url.href,observedAt:new Date().toISOString(),body});
  const digest=createHash('sha256').update(raw).digest('hex');
  await writeFile(join(dir,'provider.json'),raw,{mode:0o600});
  return {digest,requests,raw};
}
async function receipt() {
  return (await scopedQuery(`SELECT s.id AS session_id,s.status,s.projection_status,s.notes,
      r.ref_id,r.document_identifier,l.id AS link_id,
      (SELECT count(*)::int FROM comind.cm_research_refs x WHERE lower(x.document_identifier)=$2) AS ref_count,
      (SELECT count(*)::int FROM comind_pm.pm_links x WHERE x.project_id=$3::uuid AND x.external_id=$2
        AND x.metadata->>'producer'='RDEP-001') AS delivery_count
    FROM comind_pm.pm_research_sessions s LEFT JOIN comind.cm_research_refs r ON r.research_session_id=s.id
      AND lower(r.document_identifier)=$2
    LEFT JOIN comind_pm.pm_links l ON l.id=r.source_link_id
    WHERE s.session_key=$1 AND s.project_id=$3::uuid`, [sessionKey, doi, projectId])).rows;
}
async function acquire(queryFn,fetchFn) {
  return acquirePublicMetadata({ request: { classification: 'public', question: PUBLIC_QUESTION },
    captureSessionKey: sessionKey, candidateIndex: 2, fetchFn, queryFn });
}
function worker(dir,digest) {
  return new Promise((resolveWorker, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'worker'], {
      env: { ...process.env, RDEP_TEST_BARRIER_DIR: dir,RDEP_TEST_CACHE_DIGEST:digest }, stdio: ['ignore','pipe','pipe'] });
    let out = '';
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('WORKER_TIMEOUT')); }, 30000);
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => process.stderr.write(chunk));
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('close', code => {
      clearTimeout(timeout);
      if (code !== 0) reject(new Error(`WORKER_FAILED:${code}`));
      else resolveWorker(JSON.parse(out.trim()));
    });
  });
}
try {
  if (phase === 'worker') {
    const dir = resolve(process.env.RDEP_TEST_BARRIER_DIR ?? '');
    const temp = resolve(process.env.RUNNER_TEMP ?? '');
    if (!dir.startsWith(temp + sep) || !process.env.RUNNER_TEMP) throw new Error('BARRIER_PATH_DENIED');
    const raw=await readFile(join(dir,'provider.json'),'utf8');
    const digest=createHash('sha256').update(raw).digest('hex');
    assert.equal(digest,process.env.RDEP_TEST_CACHE_DIGEST);
    const cache=JSON.parse(raw);
    assert.ok(Date.parse(cache.observedAt)<=Date.now() && Date.now()-Date.parse(cache.observedAt)<300000);
    const cachedFetch=async url=>{assert.equal(url.href,cache.url);return {ok:true,json:async()=>structuredClone(cache.body)};};
    let initialRead = false;
    const query = async (sql, params) => {
      const result = await scopedQuery(sql, params);
      if (!initialRead && sql.startsWith('SELECT ref_id,document_identifier,title FROM') && sql.includes('lower(document_identifier)')) {
        initialRead = true; assert.equal(result.rows.length, 0);
        await writeFile(join(dir, `${process.pid}.ready`), 'initial canonical identity absent', { mode: 0o600 });
        const deadline = Date.now() + 20000;
        let released = false;
        while (Date.now() < deadline) {
          try { await access(join(dir, 'release')); released = true; break; } catch { await pause(); }
        }
        assert.equal(released, true);
      }
      return result;
    };
    const result = await acquire(query,cachedFetch);
    assert.equal(initialRead, true);
    emit({ ...result, pid: process.pid, initialIdentityCount: 0,providerRequests:0,cacheDigest:digest });
  } else if (phase === 'interrupt') {
    const before = await receipt(); assert.equal(before.length, 1);
    if (before[0].ref_count !== 0) {
      const prior = before[0].notes?.rdepNewSourceProof;
      assert.ok(prior && prior.baselineRefCount === 0 && prior.createdWorkers === 1
        && prior.replayedWorkers === 1 && prior.refId === before[0].ref_id, 'unreconciled prior source effect');
      emit({ proof: 'RDEP-001_NEW_SOURCE_PRIOR_RECEIPT', priorRunId: prior.runId, currentRunIsReplay: true });
    } else {
      assert.equal(before[0].status, 'open'); assert.equal(before[0].projection_status, 'synced');
      assert.equal(before[0].delivery_count,1);
      const dir = await mkdtemp(join(process.env.RUNNER_TEMP, 'rdep-new-source-'));
      try {
        const cache=await cacheLiveResponse(dir);
        const competing = Promise.allSettled([worker(dir,cache.digest), worker(dir,cache.digest)]);
        const deadline = Date.now() + 20000;
        let ready = [];
        while (Date.now() < deadline) {
          ready = (await readdir(dir)).filter(name => name.endsWith('.ready'));
          if (ready.length === 2) break;
          await pause();
        }
        // Release even on failed admission so no child is left waiting.
        await writeFile(join(dir, 'release'), 'release after independent absent reads');
        const attempts = await competing;
        assert.equal(ready.length, 2, 'both module workers must independently observe absence');
        const results = attempts.map(a => { if (a.status === 'rejected') throw a.reason; return a.value; });
        assert.equal(new Set(results.map(r => r.pid)).size, 2);
        assert.equal(new Set(results.map(r => r.refId)).size, 1);
        assert.equal(results.filter(r => !r.duplicate).length, 1);
        assert.equal(results.filter(r => r.duplicate).length, 1);
        const after = await receipt(); assert.equal(after.length, 1);
        assert.equal(after[0].ref_count, 1); assert.equal(after[0].delivery_count, 1);
        const evidence = { runId: process.env.GITHUB_RUN_ID, head: event.pull_request.head.sha,
          refId: after[0].ref_id, baselineRefCount: 0, createdWorkers: 1, replayedWorkers: 1,
          distinctWorkers: 2, initialAbsentReads: 2,cacheDigest:cache.digest,providerRequests:cache.requests,
          providerCacheRaw:cache.raw };
        await scopedQuery(`UPDATE comind_pm.pm_research_sessions SET notes=notes || jsonb_build_object('rdepNewSourceProof',$2::jsonb)
          WHERE session_key=$1 AND project_id=$3::uuid AND status='open'`, [sessionKey, JSON.stringify(evidence), projectId]);
        const checkpoint = await receipt();
        assert.equal(checkpoint.length, 1);
        assert.deepEqual(checkpoint[0].notes?.rdepNewSourceProof, evidence);
        const {providerCacheRaw,...summary}=evidence;
        emit({ proof: 'RDEP-001_NEW_SOURCE_CONCURRENT_COMMITTED', ...summary,
          sessionStatus: after[0].status, deliveryCount: 1, interruptionExit: 75 });
      } finally { await rm(dir, { recursive: true, force: true }); }
    }
    // The next process must reconcile before advancing session completion.
    process.exitCode = 75;
  } else {
    const result = await reuseCapturedResearchMetadata({captureSessionKey:sessionKey,queryFn:scopedQuery});
    assert.ok(result); assert.equal(result.duplicate, true); assert.equal(result.cacheHit,true);
    const before = await receipt(); assert.equal(before.length, 1);
    const proof = before[0].notes?.rdepNewSourceProof;
    assert.ok(proof && proof.baselineRefCount === 0 && proof.createdWorkers === 1 && proof.replayedWorkers === 1);
    assert.equal(proof.refId, result.refId);
    await scopedQuery(`UPDATE comind_pm.pm_research_sessions SET status='complete',completed_at=now()
      WHERE session_key=$1 AND project_id=$2::uuid AND status='open' AND projection_status='synced'`, [sessionKey, projectId]);
    const after = await receipt(); assert.equal(after.length, 1);
    assert.equal(after[0].status, 'complete'); assert.equal(after[0].ref_count, 1); assert.equal(after[0].delivery_count, 1);
    emit({ proof: 'RDEP-001_NEW_SOURCE_HOSTED_RESUME', doi, refId: result.refId,
      sourceProofRunId: proof.runId, deliveryCount: 1, sessionStatus: after[0].status,canonicalReuse:true,providerRequests:0 });
    // Recover the earlier rate-limited attempt from durable state. Never relabel
    // its failed concurrency assertion as a pass or delete the reference.
    const partialKey='RDEP-001-CROSSREF-20261130-NEW-SOURCE';
    const partial=await reuseCapturedResearchMetadata({captureSessionKey:partialKey,queryFn:scopedQuery});
    assert.equal(partial?.doi,'10.21275/sr24720035729'); assert.equal(partial?.cacheHit,true);
    await scopedQuery(`UPDATE comind_pm.pm_research_sessions SET status='complete',completed_at=now(),
      notes=notes || jsonb_build_object('rdepPartialRecovered',jsonb_build_object('runId',$3::text,'refId',$4::text,
        'mode','canonical_readback_no_provider_call','originalConcurrencyAccepted',false))
      WHERE session_key=$1 AND project_id=$2::uuid AND status='open' AND projection_status='synced'
        AND notes #>> '{rdepPartialRecovery,failedRunId}'='46381512155'`,
      [partialKey,projectId,process.env.GITHUB_RUN_ID,partial.refId]);
    const partialRead=await scopedQuery('SELECT status,notes FROM comind_pm.pm_research_sessions WHERE session_key=$1 AND project_id=$2::uuid',[partialKey,projectId]);
    assert.equal(partialRead.rows[0]?.status,'complete');
    assert.equal(partialRead.rows[0]?.notes?.rdepPartialRecovered?.refId,partial.refId);
    assert.equal(partialRead.rows[0]?.notes?.rdepPartialRecovered?.originalConcurrencyAccepted,false);
    emit({proof:'RDEP-001_RATE_LIMITED_SOURCE_RECOVERED',refId:partial.refId,providerRequests:0,
      sessionStatus:'complete',originalConcurrencyAccepted:false});
  }
} catch (error) {
  const code = String(error.code ?? error.message ?? 'UNCLASSIFIED_FAILURE');
  console.error(JSON.stringify({ proof: 'RDEP-001_NEW_SOURCE_FAILURE', phase,
    code: /^[A-Z0-9_:]{1,100}$/.test(code) ? code : 'ACCEPTANCE_ASSERTION_FAILED' }));
  process.exitCode = 1;
} finally { await pool.end(); }
