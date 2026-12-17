import test from 'node:test';
import assert from 'node:assert/strict';
import { screenResearchTitleV2,screenMetadataItemsV2 } from '../src/research-department/title-relevance-v2.mjs';

test('synthetic benchmark rejects two lexical false positives and recovers two missed technical titles',()=>{
  for(const title of ['Persistent cough in adults','Immune checkpoint inhibitors in cancer treatment']) {
    const result=screenResearchTitleV2(title);assert.equal(result.disposition,'off_topic_medical');
    assert.equal(result.automaticIngestionAllowed,false);
  }
  for(const title of ['Crash-consistent state machines','Exactly-once delivery under process failure']) {
    const result=screenResearchTitleV2(title);assert.equal(result.disposition,'technical_review_candidate');
    assert.equal(result.verifiedScientificClaims,0);
  }
});

test('historical topical titles are review candidates; four medical cursor hits remain excluded',()=>{
  for(const title of ['Multi-agent Coordination with Deferred Asynchronous Messaging in a Distributed Coordination Space',
    'Building Event-Driven APIs with Asynchronous Messaging','Design of service-oriented asynchronous messaging middleware'])
    assert.equal(screenResearchTitleV2(title).disposition,'technical_review_candidate');
  for(const title of ['What is the role of interleukin 10 in polymicrobial sepsis: Anti-inflammatory agent or immunosuppressant?',
    'Granulocyte colony-stimulating factor and neutrophil-related changes in local host defense during recovery from shock and intra-abdominal sepsis',
    'Assessment of peripheral vascular disease by postocclusive transcutaneous oxygen recovery time',
    'Prediction of recovery from neurosensory deficit after bilateral sagittal split osteotomy'])
    assert.equal(screenResearchTitleV2(title).disposition,'off_topic_medical');
});

test('cross-domain and unknown titles require review; no title can assert scientific acceptance',()=>{
  assert.equal(screenResearchTitleV2('Distributed messaging for sepsis care').disposition,'ambiguous_cross_domain_review');
  assert.equal(screenResearchTitleV2('A comparison of adaptive systems').disposition,'uncertain_review');
  assert.throws(()=>screenResearchTitleV2(''),{message:'TITLE_INVALID'});
  const rows=screenMetadataItemsV2([{DOI:'10.1000/example',title:['Durable workflow recovery']}]);
  assert.equal(rows[0].disposition,'technical_review_candidate');
  assert.equal(rows[0].automaticIngestionAllowed,false);
});
