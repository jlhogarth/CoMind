import assert from 'node:assert/strict';

const project = 'proj_tfOEmAph5NxtoQSFYytn2QBa';
const operation = 'NCAP-MEMORY-20261207-01';
const name = operation + '-synthetic';
const path = 'issue-632-probe.md';
const first = 'Synthetic acceptance preference: use millimeters.';
const second = 'Synthetic acceptance preference: use centimeters.';
const token = process.env.OPENAI_API_KEY;
assert.ok(token, 'The isolated Codespace needs its scoped Test key');

async function api(route, method = 'GET', body, expected) {
  const response = await fetch('https://api.openai.com/v1/agents' + route, {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + token, 'OpenAI-Project': project,
      'OpenAI-Beta': 'agents=v1', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (expected !== undefined) {
    assert.equal(response.status, expected, method + ' ' + route + ' status');
    return;
  }
  assert.ok(response.ok, method + ' ' + route + ' HTTP ' + response.status);
  return response.json();
}

const stores = await api('/memory_stores?limit=100');
assert.ok(Array.isArray(stores.data) && !stores.has_more && !stores.next, 'Incomplete project inventory');
const matches = stores.data.filter(store => store.name === name);
assert.ok(matches.length <= 1, 'Ambiguous enrollment');
const store = matches[0] ?? await api('/memory_stores', 'POST', {
  name, metadata: { operation, purpose: 'isolated_synthetic_acceptance' }
});
assert.match(store.id, /^memstore_[A-Za-z0-9_-]+$/);
const route = '/memory_stores/' + store.id;
const confirmed = await api(route);
assert.equal(confirmed.name, name);
assert.equal(confirmed.metadata.operation, operation);
assert.equal(confirmed.metadata.purpose, 'isolated_synthetic_acceptance');
const notes = route + '/notes';
async function inventory() {
  const page = await api(notes);
  assert.ok(Array.isArray(page.data) && page.has_more === false, 'Incomplete note inventory');
  assert.ok(page.data.length <= 1 && page.data.every(row => row.path === path), 'Unexpected note inventory');
  return page.data[0];
}
async function cleanup() {
  const existing = await inventory();
  if (!existing) return;
  assert.match(existing.id, /^[A-Za-z0-9_-]+$/);
  const target = notes + '/' + existing.id;
  const note = await api(target);
  assert.equal(note.path, path);
  assert.ok([first, second].includes(note.content) && Number.isSafeInteger(note.revision));
  const removed = await api(target + '?expected_revision=' + note.revision, 'DELETE');
  assert.equal(removed.deleted, true);
  assert.equal(removed.id, existing.id);
  await api(target, 'GET', undefined, 404);
}
await cleanup();
try {
  const created = await api(notes, 'POST', { path, content: first });
  assert.match(created.id, /^[A-Za-z0-9_-]+$/);
  const target = notes + '/' + created.id;
  const initial = await api(target);
  assert.equal(initial.content, first);
  assert.ok(Number.isSafeInteger(initial.revision));
  const changed = await api(target, 'POST', { content: second, expected_revision: initial.revision });
  assert.ok(changed.revision > initial.revision);
  await api(target, 'POST', { content: first, expected_revision: initial.revision }, 409);
  const snapshot = await api(target);
  assert.equal(snapshot.content, second);
  assert.equal(snapshot.revision, changed.revision);
} finally {
  await cleanup();
}
assert.equal(await inventory(), undefined);
console.log(JSON.stringify({ operation, store: store.id, staleEditStatus: 409,
  cleanup: 'empty retained Test store', inferenceRequests: 0 }));
