import assert from 'node:assert/strict';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { advancePublicPagination,readPublicPagination,assessPaginationRelevance,PAGE_SESSION_KEY } from '../src/research-department/public-pagination.mjs';

const phase=process.argv[2];
if(!['interrupt','resume'].includes(phase))throw new Error('PAGE_PHASE_DENIED');
const {pool,scopedQuery,event}=openRdepHostedTestContext();
const execution={runId:process.env.GITHUB_RUN_ID,head:event.pull_request.head.sha};
const emit=o=>process.stdout.write(JSON.stringify(o)+'\n');
try {
  let result=await readPublicPagination({queryFn:scopedQuery});let requests=0;
  if(phase==='interrupt') {
    if(!result.checkpoint.pages.length){result=await advancePublicPagination({queryFn:scopedQuery,execution});requests=result.providerRequests;}
    assert.ok(result.checkpoint.pages.length>=1);
    const first=JSON.parse(result.checkpoint.pages[0].raw);
    emit({proof:'RDEP-001_PAGE_CHECKPOINT_INTERRUPTION',sessionKey:PAGE_SESSION_KEY,
      mode:requests?'first_page_committed':'prior_checkpoint_replayed',pageCount:result.checkpoint.pages.length,
      firstPageDigest:result.checkpoint.pages[0].digest,firstPageProducer:first.producer,
      providerRequests:requests,expectedExit:75,sourceIngestionAccepted:false});
    process.exitCode=75;
  } else {
    if(!result.checkpoint.complete){result=await advancePublicPagination({queryFn:scopedQuery,execution});requests=result.providerRequests;}
    assert.equal(result.checkpoint.complete,true);assert.equal(result.checkpoint.pages.length,2);
    const frames=result.checkpoint.pages.map(p=>JSON.parse(p.raw));
    assert.equal(new Set(frames.flatMap(f=>f.items.map(i=>i.DOI))).size,4);
    const assessment={...assessPaginationRelevance(result.checkpoint),producer:execution};
    await scopedQuery(`UPDATE comind_pm.pm_research_sessions SET notes=jsonb_set(notes,'{rdepPaginationRelevance}',$2::jsonb,true)
      WHERE id=$1::uuid AND actor='RDEP-001' AND notes->'rdepPagination'=$3::jsonb`,
      [result.session.id,JSON.stringify(assessment),JSON.stringify(result.checkpoint)]);
    const checked=await readPublicPagination({queryFn:scopedQuery});
    assert.deepEqual(checked.session.notes.rdepPaginationRelevance,assessment);
    emit({proof:'RDEP-001_PAGINATION_RELEVANCE_SCREEN',matchingTitleCues:assessment.matchingDois.length,
      nonMatchingTitles:assessment.nonMatchingDois.length,disposition:assessment.disposition,
      automaticIngestionAllowed:false,verifiedScientificClaims:0,digests:assessment.checkpointDigests});
    emit({proof:'RDEP-001_TWO_PAGE_RESUME',sessionKey:PAGE_SESSION_KEY,
      mode:requests?'second_page_committed':'prior_pages_replayed',pageCount:2,uniqueMetadataCount:4,
      providerRequests:requests,digests:result.checkpoint.pages.map(p=>p.digest),
      originalProducer:frames[0].producer,status:result.session.status,projectionStatus:result.session.projection_status,
      sourceIngestionAccepted:false});
  }
} catch(e) {
  emit({proof:'RDEP-001_PAGE_FAILURE',phase,code:/^[A-Z0-9_]{1,80}$/.test(e.code??'')?e.code:'PAGE_ACCEPTANCE_FAILED'});
  process.exitCode=1;
} finally {await pool.end();}
