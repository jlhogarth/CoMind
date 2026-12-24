// A review queue filter for the fixed public messaging/recovery question.
// Bibliographic titles are untrusted cues, never scientific evidence or an
// authority to ingest a paper, its abstract or its full text.
const messaging = /\b(?:messag(?:e|es|ing)|coordination|delivery)\b/i;
const messagingContext = /\b(?:asynchronous|event[- ]driven|distributed|service[- ]oriented|multi[- ]?agent|inter[- ]?agent|software agents?|AI agents?|middleware|exactly[- ]once|process failure)\b/i;
const workflow = /\bworkflows?\b/i;
const workflowContext = /\b(?:durable|recovery|interruption|persistent|checkpoints?|multi[- ]?agent|software agents?|AI agents?)\b/i;
const crashState = /\bcrash[- ]consistent\b.*\bstate machines?\b/i;
const onceFailure = /\bexactly[- ]once\b.*\bdelivery\b.*\bprocess failure\b/i;
const medical = /\b(?:cough|cancer|immune|immunosuppressant|interleukin|sepsis|neutrophil|granulocyte|shock|vascular|osteotomy|neurosensory|inhibitors?|intra[- ]abdominal)\b/i;

export function screenResearchTitleV2(title) {
  if(typeof title!=='string'||title.length===0||title.length>1000)throw new TypeError('TITLE_INVALID');
  const normalized=title.normalize('NFKC');
  const messagePair=messaging.test(normalized)&&messagingContext.test(normalized);
  const workflowPair=workflow.test(normalized)&&workflowContext.test(normalized);
  const technical=messagePair||workflowPair||crashState.test(normalized)||onceFailure.test(normalized);
  const clinical=medical.test(normalized);
  const disposition=technical&&clinical?'ambiguous_cross_domain_review':technical?'technical_review_candidate':clinical?'off_topic_medical':'uncertain_review';
  return {policyVersion:2,disposition,technicalCue:technical,medicalCue:clinical,
    automaticIngestionAllowed:false,verifiedScientificClaims:0};
}

export function screenMetadataItemsV2(items) {
  if(!Array.isArray(items))throw new TypeError('ITEMS_INVALID');
  return items.map(item=>({doi:item.DOI,...screenResearchTitleV2(item.title?.[0])}));
}
