import type { ProviderWrite, RunBookWriter, WriteSnapshot } from './write-trigger.js';

const docsOrigin = 'https://docs.googleapis.com';
export const docsWriteScope = 'https://www.googleapis.com/auth/documents';

type Element = {
  paragraph?: { elements?: { textRun?: { content?: string } }[] };
  table?: { tableRows: { tableCells: { content: Element[] }[] }[] };
  tableOfContents?: { content: Element[] };
};

type Tab = {
  tabProperties: { tabId: string };
  documentTab: { body: { content: Element[] } };
  childTabs?: Tab[];
};

function bodyText(elements: Element[]): string {
  return elements.map(node => {
    if (node.paragraph) return (node.paragraph.elements ?? []).map(part => part.textRun?.content ?? '').join('');
    if (node.table) return node.table.tableRows.flatMap(row => row.tableCells).map(cell => bodyText(cell.content)).join('');
    if (node.tableOfContents) return bodyText(node.tableOfContents.content);
    return '';
  }).join('');
}

// An inline text run can be proposed rather than committed. Hold the whole
// read if pending content suggestions exist anywhere in the inspected body,
// including nested cells and child tabs. A later acceptance/rejection is a
// document revision change, so never dispatch against that ambiguous snapshot.
function hasContentSuggestions(body: unknown): boolean {
  const pending: unknown[] = [body];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'suggestedInsertionIds' || key === 'suggestedDeletionIds')
        && (!Array.isArray(child) || child.length > 0)) return true;
      if (child && typeof child === 'object') pending.push(child);
    }
  }
  return false;
}

function readSnapshot(value: unknown, volumeId: string): WriteSnapshot {
  const doc = value as { documentId?: string; revisionId?: string; suggestionsViewMode?: string; tabs?: Tab[] } | null;
  if (!doc || doc.documentId !== volumeId || typeof doc.revisionId !== 'string' || !doc.revisionId
    || !Array.isArray(doc.tabs) || !doc.tabs.length) throw new Error('Google Docs readback incomplete');
  const snapshot: WriteSnapshot = { revision: doc.revisionId, tabIds: [], tabText: [] };
  if (doc.suggestionsViewMode !== 'SUGGESTIONS_INLINE') {
    return { ...snapshot, readBlocker: 'unexpected_suggestions_view' };
  }
  function visit(tabs: Tab[], depth: number) {
    if (depth > 3 || !Array.isArray(tabs)) throw new Error('Google Docs tabs incomplete');
    for (const tab of tabs) {
      const id = tab?.tabProperties?.tabId;
      if (!id || snapshot.tabIds.includes(id) || snapshot.tabIds.length === 100
        || !Array.isArray(tab.documentTab?.body?.content)) throw new Error('Google Docs tab incomplete');
      snapshot.tabIds.push(id);
      const body = tab.documentTab.body.content;
      if (hasContentSuggestions(body)) snapshot.readBlocker = 'pending_content_suggestions';
      snapshot.tabText.push(bodyText(body));
      if (tab.childTabs?.length) visit(tab.childTabs, depth + 1);
      else if (tab.childTabs !== undefined && !Array.isArray(tab.childTabs)) throw new Error('Google Docs tabs incomplete');
    }
  }
  visit(doc.tabs, 1);
  return snapshot.readBlocker ? { ...snapshot, tabText: [] } : snapshot;
}

async function classifyWrite(response: Response, volumeId: string): Promise<ProviderWrite> {
  if (response.ok) {
    const body = await response.json() as { documentId?: string; replies?: unknown[] };
    return body?.documentId === volumeId && Array.isArray(body.replies) && body.replies.length === 1
      ? { state: 'accepted' }
      : { state: 'uncertain', reason: 'acknowledgment_unknown', status: response.status };
  }
  const status = response.status;
  if (status < 400 || status === 408 || status === 429 || status >= 500) {
    return { state: 'uncertain', reason: 'acknowledgment_unknown', status };
  }
  // Generic FAILED_PRECONDITION can also be a hard document limit. Only a specific
  // mismatch in Google's response can make a refusal eligible for a fresh-revision retry.
  if (status === 400 || status === 409 || status === 412) {
    const error = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    if (/revision ID.*(?:does not|doesn't) match (?:the )?current revision/i.test(error?.error?.message ?? '')) {
      return { state: 'refused', reason: 'revision_conflict', status };
    }
  }
  return { state: 'refused', reason: 'provider_refusal', status };
}

export function createGoogleRunBookWriter(
  authorizedVolume: string, authorizedTab: string, token: () => Promise<string | null>, fetchImpl: typeof fetch = fetch,
): RunBookWriter {
  async function request(volumeId: string, append?: { tabId: string; revision: string; entry: string }) {
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(volumeId)) throw new Error('Invalid Google Docs volume ID');
    const access = await token();
    if (!access) throw new Error('Google Docs writer credential unavailable');
    const url = new URL(`/v1/documents/${volumeId}${append ? ':batchUpdate' : ''}`, docsOrigin);
    if (!append) {
      url.searchParams.set('includeTabsContent', 'true');
      url.searchParams.set('suggestionsViewMode', 'SUGGESTIONS_INLINE');
    }
    const body = append ? JSON.stringify({
      writeControl: { requiredRevisionId: append.revision },
      requests: [{ insertText: { endOfSegmentLocation: { tabId: append.tabId }, text: `\n${append.entry}\n` } }],
    }) : undefined;
    return fetchImpl(url, {
      method: append ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${access}`, ...(append ? { 'Content-Type': 'application/json' } : {}) },
      body, redirect: 'error', signal: AbortSignal.timeout(12_000),
    });
  }
  return {
    async read(volumeId) {
      const response = await request(volumeId);
      if (!response.ok) throw new Error('Google Docs readback unavailable');
      return readSnapshot(await response.json(), volumeId);
    },
    async append(input) {
      if (input.volumeId !== authorizedVolume || input.tabId !== authorizedTab || !input.revision) {
        return { state: 'refused', reason: 'provider_refusal' };
      }
      return classifyWrite(await request(input.volumeId, input), input.volumeId);
    },
  };
}
