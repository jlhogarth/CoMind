import { ResearchGateError, MAX_METADATA_BYTES } from './public-acquisition.mjs';

// This module does not dispatch requests. The current provider registry row is
// DISABLED/suspended and hidden from the research operator by RLS.
export const DATACITE_ENDPOINT = 'https://api.datacite.org/dois';
export const DATACITE_FIELDS = 'doi,titles,publisher,types,state';
export const DATACITE_QUESTION = 'titles.title:(asynchronous AND messaging) AND types.resourceTypeGeneral:(Text OR Software OR Dataset)';
const TERMS = 'https://support.datacite.org/docs/datacite-data-file-use-policy';
const ENTITLEMENT = 'https://datacite.org/fees/';
const DOI = /^10\.\d{4,9}\/[\w.()/:;+-]+$/i;

function exactZero(value) {
  return value === 0 || (typeof value === 'string' && /^0(?:\.0+)?$/.test(value));
}

export function inspectDataCiteCandidate(provider, now = new Date()) {
  if (provider?.id !== 'datacite' || provider?.endpoint !== DATACITE_ENDPOINT ||
      provider?.mode !== 'DISABLED' || provider?.authorization_state !== 'suspended' ||
      !exactZero(provider?.incremental_cost_usd) || provider?.paid_fallback !== false ||
      provider?.free_entitlement_verified !== true || provider?.terms_evidence_url !== TERMS ||
      provider?.entitlement_evidence_url !== ENTITLEMENT) {
    throw new ResearchGateError('PROVIDER_CANDIDATE_INVALID');
  }
  const verified = Date.parse(provider.verified_at ?? '');
  const due = Date.parse(provider.review_due_at ?? '');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !Number.isFinite(verified) ||
      verified > now.getTime() || !Number.isFinite(due) || due <= now.getTime()) {
    throw new ResearchGateError('ENTITLEMENT_STALE');
  }
  return Object.freeze({ provider: 'datacite', readiness: 'UNDER_REVIEW', dispatchAllowed: false,
    credentialRequired: false, metadataOnly: true });
}

export function dataCitePageUrl(cursor = '1') {
  if (typeof cursor !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(cursor)) {
    throw new ResearchGateError('PROVIDER_CURSOR_UNVERIFIED');
  }
  const url = new URL(DATACITE_ENDPOINT);
  url.searchParams.set('query', DATACITE_QUESTION);
  url.searchParams.set('page[size]', '2');
  url.searchParams.set('fields[dois]', DATACITE_FIELDS);
  url.searchParams.set('page[cursor]', cursor);
  return url;
}

export function verifyDataCiteNextLink(next, priorCursor = '1') {
  if (next === null) return null;
  if (typeof next !== 'string' || next.length > 8192) throw new ResearchGateError('PROVIDER_CURSOR_UNVERIFIED');
  let url;
  try { url = new URL(next); } catch { throw new ResearchGateError('PROVIDER_CURSOR_UNVERIFIED'); }
  if (url.origin + url.pathname !== DATACITE_ENDPOINT || url.username || url.password || url.hash ||
      url.searchParams.get('query') !== DATACITE_QUESTION || url.searchParams.get('page[size]') !== '2' ||
      url.searchParams.get('fields[dois]') !== DATACITE_FIELDS ||
      [...url.searchParams.keys()].sort().join(',') !== ['query','page[size]','fields[dois]','page[cursor]'].sort().join(',')) {
    throw new ResearchGateError('PROVIDER_NEXT_DESTINATION_MISMATCH');
  }
  const cursor = url.searchParams.get('page[cursor]');
  dataCitePageUrl(cursor);
  if (cursor === priorCursor) throw new ResearchGateError('PAGINATION_NO_PROGRESS');
  return cursor;
}

function projectItem(item) {
  const a = item?.attributes;
  const doi = typeof a?.doi === 'string' ? a.doi.trim().toLowerCase() : '';
  const title = Array.isArray(a?.titles) && typeof a.titles[0]?.title === 'string' ? a.titles[0].title.trim() : '';
  const kind = a?.types?.resourceTypeGeneral;
  if (item?.type !== 'dois' || typeof item.id !== 'string' || item.id.trim().toLowerCase() !== doi ||
      doi.length > 300 || !DOI.test(doi) || !title || title.length > 500 ||
      a?.state !== 'findable' || typeof a.publisher !== 'string' || !a.publisher.trim() || a.publisher.length > 500 ||
      typeof kind !== 'string' || !['Text','Software','Dataset','ComputationalNotebook'].includes(kind)) {
    throw new ResearchGateError('INVALID_PROVIDER_METADATA');
  }
  return {
    document_identifier: doi, title, url: `https://doi.org/${encodeURIComponent(doi)}`,
    publisher: a.publisher.trim(), authority_level: 'unverified', lifecycle_status: 'candidate',
    metadata: { provider: 'datacite', provider_type: kind, inspection_depth: 'metadata',
      metadata_rights: 'DataCite_deposited_metadata_CC0', linked_resource_rights: 'unknown_no_fetch',
      provider_reference: `${DATACITE_ENDPOINT}/${encodeURIComponent(doi)}` },
  };
}

// A response may include abstracts, content URLs, people and untrusted text.
// Only a strict bibliographic projection crosses this boundary.
export function minimizeDataCitePage(body, priorCursor = '1') {
  if (!body || !Array.isArray(body.data) || body.data.length > 2)
    throw new ResearchGateError('DATACITE_RESPONSE_DATA_INVALID');
  if (!body.links || typeof body.links !== 'object' || Array.isArray(body.links))
    throw new ResearchGateError('DATACITE_RESPONSE_LINKS_INVALID');
  if (Object.hasOwn(body.links, 'next') && body.links.next !== null && typeof body.links.next !== 'string')
    throw new ResearchGateError('DATACITE_RESPONSE_NEXT_INVALID');
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_METADATA_BYTES)
    throw new ResearchGateError('DATACITE_RESPONSE_SIZE_EXCEEDED');
  const records = body.data.map(projectItem);
  if (new Set(records.map(r => r.document_identifier)).size !== records.length) {
    throw new ResearchGateError('DUPLICATE_PROVIDER_IDENTITY');
  }
  // JSON:API terminal pages may omit the optional next link entirely.
  const nextCursor = verifyDataCiteNextLink(body.links.next ?? null, priorCursor);
  if (records.length < 2 && nextCursor !== null) throw new ResearchGateError('PROVIDER_NEXT_UNEXPECTED');
  return { records, nextCursor, metadataOnly: true, automaticIngestionAllowed: false };
}

export function authorizeDataCiteTestDispatch(provider, now = new Date()) {
  if (provider?.id !== 'datacite' || provider?.endpoint !== DATACITE_ENDPOINT ||
      provider?.mode !== 'FREE_ONLY' || provider?.authorization_state !== 'active') {
    throw new ResearchGateError('PROVIDER_UNAUTHORIZED');
  }
  if (!exactZero(provider.incremental_cost_usd) || provider.paid_fallback !== false ||
      provider.free_entitlement_verified !== true || provider.terms_evidence_url !== TERMS ||
      provider.entitlement_evidence_url !== ENTITLEMENT) {
    throw new ResearchGateError('COST_UNVERIFIED');
  }
  const verified=Date.parse(provider.verified_at??''),due=Date.parse(provider.review_due_at??'');
  if (!(now instanceof Date)||!Number.isFinite(now.getTime())||!Number.isFinite(verified)||
      verified>now.getTime()||!Number.isFinite(due)||due<=now.getTime()) {
    throw new ResearchGateError('ENTITLEMENT_STALE');
  }
  return dataCitePageUrl('1');
}
