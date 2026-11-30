import { createHash } from 'node:crypto';

// Deliberately bounded to one public question. Internal assignments require a
// separate disclosure decision before they can reach any external provider.
export const PUBLIC_QUESTION = 'durable workflows interruption recovery asynchronous agent messaging';
export const CROSSREF_ENDPOINT = 'https://api.crossref.org/works';
export const MAX_METADATA_BYTES = 65536;

export class ResearchGateError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function authorizePublicDispatch(request, provider, now = new Date(), candidateIndex = 0) {
  if (request?.classification !== 'public' || request?.question !== PUBLIC_QUESTION ||
      (request?.attachments !== undefined && (!Array.isArray(request.attachments) || request.attachments.length !== 0)) || request?.metadata || request?.extraArguments ||
      Object.keys(request ?? {}).some(key => !['classification', 'question', 'attachments'].includes(key))) {
    throw new ResearchGateError('DISCLOSURE_DENIED');
  }
  if (provider?.id !== 'crossref' || provider?.endpoint !== CROSSREF_ENDPOINT ||
      provider?.mode !== 'FREE_ONLY' || provider?.authorization_state !== 'active') {
    throw new ResearchGateError('PROVIDER_UNAUTHORIZED');
  }
  const cost = provider?.incremental_cost_usd;
  if (!(cost === 0 || (typeof cost === 'string' && /^0(?:\.0+)?$/.test(cost))) ||
      provider?.paid_fallback !== false || provider?.free_entitlement_verified !== true ||
      provider?.terms_evidence_url !== 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/' ||
      provider?.entitlement_evidence_url !== 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/') {
    throw new ResearchGateError('COST_UNVERIFIED');
  }
  const verified = Date.parse(provider.verified_at ?? '');
  const due = Date.parse(provider.review_due_at ?? '');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !Number.isFinite(verified) || verified > now.getTime() ||
      !Number.isFinite(due) || due <= now.getTime()) {
    throw new ResearchGateError('ENTITLEMENT_STALE');
  }
  if (!Number.isInteger(candidateIndex) || candidateIndex < 0 || candidateIndex > 2) {
    throw new ResearchGateError('CANDIDATE_BOUND_DENIED');
  }
  return new URL(`${CROSSREF_ENDPOINT}?query=${encodeURIComponent(PUBLIC_QUESTION)}&rows=${candidateIndex + 1}&select=DOI,title,publisher,type`);
}

function normalizeWork(item) {
  const doi = typeof item?.DOI === 'string' ? item.DOI.trim().toLowerCase() : '';
  const title = Array.isArray(item?.title) && typeof item.title[0] === 'string' ? item.title[0].trim() : '';
  if (doi.length > 300 || !/^10\.\d{4,9}\/[\w.()/:;+-]+$/i.test(doi) || !title || title.length > 500
      || (item.publisher != null && (typeof item.publisher !== 'string' || item.publisher.length > 500))) {
    throw new ResearchGateError('INVALID_PROVIDER_METADATA');
  }
  const sourceKind = item.type === 'standard' ? 'standard'
    : ['journal-article','proceedings-article'].includes(item.type) ? 'paper' : null;
  if (!sourceKind) throw new ResearchGateError('UNSUPPORTED_PROVIDER_KIND');
  return {
    title,
    url: `https://doi.org/${encodeURIComponent(doi)}`,
    document_identifier: doi,
    publisher: typeof item.publisher === 'string' ? item.publisher.slice(0, 500) : null,
    source_kind: sourceKind,
    authority_level: 'unverified',
    lifecycle_status: 'candidate',
    // Rights unknown: retain bibliographic metadata only, never abstract/full text.
    metadata: { rights: 'unknown_metadata_only', provider: 'crossref', provider_type:item.type, inspection_depth: 'metadata',
      provider_reference: `https://api.crossref.org/works/${encodeURIComponent(doi)}` },
  };
}

// A provider may ignore select. Only these bibliographic fields cross the
// response boundary; instructions, credentials, attachments and full text do not.
export function minimizePublicMetadataResponse(body, maxItems = 3) {
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > 3
      || !Array.isArray(body?.message?.items) || body.message.items.length < 1
      || body.message.items.length > maxItems) throw new ResearchGateError('INVALID_PROVIDER_RESPONSE');
  return { message: { items: body.message.items.map(item => {
    const normalized = normalizeWork(item);
    return { DOI: normalized.document_identifier, title: [normalized.title],
      publisher: normalized.publisher, type: item.type };
  }) } };
}

export async function readBoundedProviderJSON(response) {
  let body;
  try {
    const declared = response.headers?.get?.('content-length');
    if (declared != null && (!/^\d+$/.test(declared) || Number(declared) > MAX_METADATA_BYTES)) {
      await response.body?.cancel?.();
      throw new ResearchGateError('PROVIDER_RESPONSE_TOO_LARGE');
    }
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      let size = 0; const chunks = [];
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > MAX_METADATA_BYTES) {
            await reader.cancel();
            throw new ResearchGateError('PROVIDER_RESPONSE_TOO_LARGE');
          }
          chunks.push(Buffer.from(chunk.value));
        }
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } finally { reader.releaseLock(); }
    } else {
      // Injected deterministic transports use the same size and schema boundary.
      body = await response.json();
      if (Buffer.byteLength(JSON.stringify(body) ?? '') > MAX_METADATA_BYTES) throw new ResearchGateError('PROVIDER_RESPONSE_TOO_LARGE');
    }
  } catch (error) {
    if (error instanceof ResearchGateError) throw error;
    if (['TimeoutError','AbortError'].includes(error?.name)) throw new ResearchGateError('PROVIDER_TIMEOUT');
    throw new ResearchGateError('INVALID_PROVIDER_RESPONSE');
  }
  return body;
}

export async function readPublicMetadataResponse(response, maxItems = 3) {
  return minimizePublicMetadataResponse(await readBoundedProviderJSON(response), maxItems);
}

export function verifyPublicMetadataCache(raw, expectedDigest, expectedUrl, now = new Date()) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_METADATA_BYTES
      || typeof expectedDigest !== 'string' || !/^[0-9a-f]{64}$/.test(expectedDigest)
      || createHash('sha256').update(raw).digest('hex') !== expectedDigest) {
    throw new ResearchGateError('SOURCE_CACHE_CHECKSUM_MISMATCH');
  }
  let cache;
  try { cache = JSON.parse(raw); } catch { throw new ResearchGateError('SOURCE_CACHE_INVALID'); }
  const observed = Date.parse(cache?.observedAt ?? '');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !Number.isFinite(observed)
      || observed > now.getTime() || now.getTime() - observed >= 300000) throw new ResearchGateError('SOURCE_CACHE_STALE');
  if (!(expectedUrl instanceof URL) || expectedUrl.origin + expectedUrl.pathname !== CROSSREF_ENDPOINT
      || cache.url !== expectedUrl.href) throw new ResearchGateError('SOURCE_CACHE_DESTINATION_MISMATCH');
  const rows = Number(expectedUrl.searchParams.get('rows'));
  if (expectedUrl.searchParams.get('query') !== PUBLIC_QUESTION
      || expectedUrl.searchParams.get('select') !== 'DOI,title,publisher,type'
      || [...expectedUrl.searchParams.keys()].join(',') !== 'query,rows,select') throw new ResearchGateError('SOURCE_CACHE_DESTINATION_MISMATCH');
  return minimizePublicMetadataResponse(cache.body, rows);
}

async function loadCapture(queryFn, captureSessionKey) {
  if (typeof captureSessionKey !== 'string' || !/^RDEP-001-[A-Z0-9-]{1,160}$/.test(captureSessionKey)) {
    throw new ResearchGateError('SOURCE_CAPTURE_REQUIRED');
  }
  // Capture/projection comes from the existing private ledger, not caller flags.
  const captures = await queryFn(`SELECT s.id AS session_id,s.status,s.projection_status,s.projection_ref,s.projection_synced_at,
      l.id AS source_link_id,l.external_id AS doi,l.title,l.url,l.metadata
    FROM comind_pm.pm_research_sessions s JOIN comind_pm.pm_links l
      ON l.project_id=s.project_id AND l.metadata->>'research_session'=s.session_key
    WHERE s.project_id='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f'::uuid
      AND s.session_key=$1 AND s.actor='RDEP-001' AND l.metadata->>'producer'='RDEP-001'
    LIMIT 2`, [captureSessionKey]);
  const capture = captures.rows.length === 1 ? captures.rows[0] : null;
  if (!capture || !['open', 'complete'].includes(capture.status) || capture.projection_status !== 'synced'
      || !capture.projection_synced_at
      || !capture.projection_ref?.startsWith('https://docs.google.com/document/d/1WmqICtYFI06mEza5iaUUHT_o-CpeQM4gSl6v4FndksA/edit#')
      || !capture.session_id || !capture.source_link_id || capture.metadata?.capture_mode !== 'write_through'
      || ['source_type','evidence_status','purpose','relevance','accessed_on'].some(key => !capture.metadata?.[key])) {
    throw new ResearchGateError('SOURCE_CAPTURE_UNVERIFIED');
  }
  return capture;
}

export async function acquirePublicMetadata({ request, fetchFn = fetch, queryFn, now = new Date(),
  captureSessionKey, candidateIndex = 0 }) {
  if (typeof queryFn !== 'function') throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');
  // The request cannot supply entitlement. A privileged database row is the
  // sole provider authority for this bounded path.
  const providers = await queryFn(
    'SELECT id,endpoint,mode,authorization_state,incremental_cost_usd,paid_fallback,free_entitlement_verified,terms_evidence_url,entitlement_evidence_url,verified_at,review_due_at FROM comind.cm_research_providers WHERE id=$1',
    ['crossref'],
  );
  if (providers.rows.length !== 1) throw new ResearchGateError('PROVIDER_UNAUTHORIZED');
  const url = authorizePublicDispatch(request, providers.rows[0], now, candidateIndex);
  const capture = await loadCapture(queryFn, captureSessionKey);
  let response;
  try {
    response = await fetchFn(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000) });
  } catch (error) {
    if (error instanceof ResearchGateError) throw error;
    if (['TimeoutError','AbortError'].includes(error?.name)) throw new ResearchGateError('PROVIDER_TIMEOUT');
    throw new ResearchGateError('PROVIDER_UNAVAILABLE');
  }
  if (!response?.ok) throw new ResearchGateError(response?.status === 429 ? 'PROVIDER_RATE_LIMITED'
    : [401,403].includes(response?.status) ? 'PROVIDER_AUTHORIZATION_REJECTED' : 'PROVIDER_UNAVAILABLE');
  const body = await readPublicMetadataResponse(response, candidateIndex + 1);
  const item = body?.message?.items?.[candidateIndex];
  const record = normalizeWork(item);
  if (capture.doi !== record.document_identifier || capture.title !== record.title
      || capture.url !== `https://doi.org/${record.document_identifier}`) {
    throw new ResearchGateError('SOURCE_CAPTURE_MISMATCH');
  }
  const evidenceId = createHash('sha256').update(`${record.document_identifier}|${PUBLIC_QUESTION}`).digest('hex');
  const existing = await queryFn(
    'SELECT ref_id,document_identifier,title FROM comind.cm_research_refs WHERE lower(document_identifier)=$1 ORDER BY created_at LIMIT 2',
    [record.document_identifier],
  );
  if (existing.rows.length > 1) throw new ResearchGateError('IDENTITY_COLLISION');
  if (existing.rows[0] && existing.rows[0].title !== record.title) throw new ResearchGateError('CANONICAL_METADATA_CONFLICT');
  let refId = existing.rows[0]?.ref_id;
  let duplicate = Boolean(refId);
  if (!refId) {
    if (capture.status !== 'open') throw new ResearchGateError('SOURCE_SESSION_CLOSED');
    const created = await queryFn(
      `INSERT INTO comind.cm_research_refs
        (title,url,document_identifier,publisher,source_kind,authority_level,lifecycle_status,metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT DO NOTHING RETURNING ref_id`,
      [record.title, record.url, record.document_identifier, record.publisher,
        record.source_kind, record.authority_level, record.lifecycle_status, JSON.stringify(record.metadata)],
    );
    refId = created.rows[0]?.ref_id;
    if (!refId) duplicate = true;
  }
  const identity = await queryFn(
    'SELECT ref_id,document_identifier,title FROM comind.cm_research_refs WHERE lower(document_identifier)=$1 ORDER BY created_at LIMIT 2',
    [record.document_identifier],
  );
  if (identity.rows.length !== 1 || (refId && identity.rows[0].ref_id !== refId)) {
    throw new ResearchGateError('IDENTITY_COLLISION');
  }
  refId = identity.rows[0].ref_id;
  if (identity.rows[0].title !== record.title) throw new ResearchGateError('CANONICAL_METADATA_CONFLICT');
  // Existing column grants allow this resumable binding without broadening INSERT
  // rights. A failed binding leaves a visible partial checkpoint, never success.
  let readback = await queryFn(
    'SELECT ref_id,document_identifier,title,research_session_id,source_link_id,lifecycle_status FROM comind.cm_research_refs WHERE ref_id=$1', [refId],
  );
  if (readback.rows.length !== 1 || readback.rows[0].document_identifier !== record.document_identifier
      || readback.rows[0].title !== record.title) throw new ResearchGateError('READBACK_MISMATCH');
  if (readback.rows[0].lifecycle_status !== 'candidate') throw new ResearchGateError('SOURCE_REUSE_UNAVAILABLE');
  if (readback.rows[0].research_session_id === null && readback.rows[0].source_link_id === null) {
    await queryFn(`UPDATE comind.cm_research_refs SET research_session_id=$2::uuid,source_link_id=$3::uuid
      WHERE ref_id=$1::uuid AND research_session_id IS NULL AND source_link_id IS NULL AND lifecycle_status='candidate'`,
      [refId, capture.session_id, capture.source_link_id]);
    readback = await queryFn(
      'SELECT ref_id,document_identifier,title,research_session_id,source_link_id,lifecycle_status FROM comind.cm_research_refs WHERE ref_id=$1', [refId]);
  }
  if (readback.rows.length !== 1 || readback.rows[0].document_identifier !== record.document_identifier
      || readback.rows[0].title !== record.title) {
    throw new ResearchGateError('READBACK_MISMATCH');
  }
  if (readback.rows[0].research_session_id !== capture.session_id || readback.rows[0].source_link_id !== capture.source_link_id) {
    throw new ResearchGateError('SOURCE_BINDING_CONFLICT');
  }
  if (readback.rows[0].lifecycle_status !== 'candidate') throw new ResearchGateError('SOURCE_REUSE_UNAVAILABLE');
  return { refId, doi: record.document_identifier, evidenceId, duplicate,
    rights: 'unknown_metadata_only', readbackVerified: true, provider: 'crossref' };
}


// Canonical reuse is read-only and needs no provider entitlement or network.
export async function reuseCapturedResearchMetadata({ captureSessionKey, queryFn }) {
  if (typeof queryFn !== 'function') throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');
  const capture = await loadCapture(queryFn, captureSessionKey);
  const { rows } = await queryFn(`SELECT ref_id,document_identifier,title,research_session_id,source_link_id,lifecycle_status,
      metadata->>'rights' AS rights,metadata->>'provider' AS provider
    FROM comind.cm_research_refs WHERE lower(document_identifier)=$1 ORDER BY created_at LIMIT 2`, [capture.doi]);
  if (rows.length === 0) return null;
  if (rows.length !== 1) throw new ResearchGateError('IDENTITY_COLLISION');
  const row = rows[0];
  if(row.lifecycle_status!=='candidate')throw new ResearchGateError('SOURCE_REUSE_UNAVAILABLE');
  if (row.research_session_id !== capture.session_id || row.source_link_id !== capture.source_link_id
      || row.document_identifier !== capture.doi || row.title !== capture.title
      || row.rights !== 'unknown_metadata_only' || row.provider !== 'crossref') {
    throw new ResearchGateError('SOURCE_BINDING_CONFLICT');
  }
  return {refId:row.ref_id,doi:row.document_identifier,
    evidenceId:createHash('sha256').update(`${row.document_identifier}|${PUBLIC_QUESTION}`).digest('hex'),
    duplicate:true,rights:row.rights,provider:row.provider,readbackVerified:true,cacheHit:true};
}
