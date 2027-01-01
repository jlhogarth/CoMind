// Isolated Test-only proof of the official SDK TaskStore extension contract.
// SQLite and the effect are disposable synthetic fixtures; no external writes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { TasksExtension } from '@modelcontextprotocol/server/ext/tasks';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { TasksClientExtension } from '@modelcontextprotocol/client/ext/tasks';
import * as z from 'zod/v4';
import { observeNativeTask, requestNativeCancellation } from './ncap_native_mcp_adapter.mjs';

const result = { content: [{ type: 'text', text: 'synthetic-recovered' }] };
const valid = value => value?.content?.length === 1 &&
  value.content[0].type === 'text' && value.content[0].text === 'synthetic-recovered';
const owner = 'fixture-owner';
const foreign = 'fixture-foreign';

// This store supports only the bounded synthetic tool, and never requests
// input. Its one database transaction fences both the test effect and result.
class TestStore {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=2000;
      CREATE TABLE IF NOT EXISTS task(
        id TEXT PRIMARY KEY, principal TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('working','completed','cancelled')),
        created INTEGER NOT NULL, updated INTEGER NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS effect(task_id TEXT PRIMARY KEY);
    `);
  }
  lookup(id, principal) {
    if (typeof principal !== 'string') return undefined;
    return this.db.prepare('SELECT * FROM task WHERE id=? AND principal=? AND expires>?')
      .get(id, principal, Date.now());
  }
  snapshot(row) {
    return {
      taskId: row.id, status: row.status,
      createdAt: new Date(row.created).toISOString(),
      lastUpdatedAt: new Date(row.updated).toISOString(),
      ttlMs: row.expires - row.created, pollIntervalMs: 100,
      ...(row.status === 'completed' ? { result } : {}),
    };
  }
  async create(params) {
    assert.equal(params.principal, owner);
    assert.equal(params.ttlMs, 60_000);
    const now = Date.now();
    const id = randomUUID();
    this.db.prepare("INSERT INTO task VALUES (?,?,'working',?,?,?)")
      .run(id, params.principal, now, now, now + params.ttlMs);
    return this.snapshot(this.lookup(id, params.principal));
  }
  async get(id, access) {
    const row = this.lookup(id, access?.principal);
    return row ? this.snapshot(row) : undefined;
  }
  async update() {
    // The fixture has no input-request capability, even for its owner.
    return false;
  }
  async cancel(id, access) {
    const row = this.lookup(id, access?.principal);
    if (!row) return false;
    this.db.prepare("UPDATE task SET status='cancelled',updated=? WHERE id=? AND principal=? AND status='working' AND expires>?")
      .run(Date.now(), id, access.principal, Date.now());
    return true;
  }
  recover() {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const now = Date.now();
      const rows = this.db.prepare("SELECT id FROM task WHERE principal=? AND status='working' AND expires>?").all(owner, now);
      for (const { id } of rows) {
        this.db.prepare('INSERT INTO effect VALUES (?)').run(id);
        const changed = this.db.prepare("UPDATE task SET status='completed',updated=? WHERE id=? AND status='working'").run(now, id);
        assert.equal(changed.changes, 1);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
if (process.argv[2] === 'server') {
  const [, , , path, principal, mode] = process.argv;
  assert.ok([owner, foreign].includes(principal));
  assert.ok(['hold', 'recover'].includes(mode));
  const store = new TestStore(path);
  // Replacement only, with a fixed fixture identity. No external work.
  if (mode === 'recover') {
    assert.equal(principal, owner);
    store.recover();
  }
  await serveStdio(() => {
    // This maps an isolated process argument to a synthetic principal;
    // it tests store access filtering, not deployed authentication.
    const extension = new TasksExtension(store, { principal: () => principal });
    const server = new McpServer({ name: 'comind-restart-fixture', version: '1.0.0' },
      { extensions: [extension] });
    server.registerTool('bounded_test_work', {
      description: 'Create one synthetic task in the disposable store.',
      inputSchema: z.object({}),
    }, async (_args, ctx) => extension.create(ctx, { ttlMs: 60_000, pollIntervalMs: 100 }));
    return server;
  });
} else {
  const directory = await mkdtemp(join(tmpdir(), 'comind-mcp-restart-'));
  const path = join(directory, 'test.sqlite');
  let active;
  async function connect(principal, mode) {
    const extension = new TasksClientExtension();
    const client = new Client({ name: 'restart-test', version: '1.0.0' },
      { versionNegotiation: { mode: 'auto' }, extensions: [extension] });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(import.meta.url), 'server', path, principal, mode],
    });
    active = { extension, client, transport };
    await client.connect(transport);
    return active;
  }
  async function killChild() {
    const { client, transport } = active;
    const pid = transport.pid;
    assert.ok(Number.isInteger(pid) && pid > 0 && pid !== process.pid);
    process.kill(pid, 'SIGKILL');
    await client.close();
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    active = undefined;
    return pid;
  }
  try {
    const first = await connect(owner, 'hold');
    const firstTask = await first.extension.callTool({ name: 'bounded_test_work', arguments: {} });
    const cancelTask = await first.extension.callTool({ name: 'bounded_test_work', arguments: {} });
    assert.equal(firstTask.kind, 'task');
    assert.equal(cancelTask.kind, 'task');
    const id = firstTask.task.taskId;
    const cid = cancelTask.task.taskId;
    assert.notEqual(id, cid);
    assert.equal((await first.extension.get(id)).status, 'working');
    assert.equal((await requestNativeCancellation(first.extension, cid, { validateResult: valid })).state, 'cancelled');
    const dead = await killChild();

    const denied = await connect(foreign, 'hold');
    for (const taskId of [id, cid, randomUUID()]) {
      await assert.rejects(denied.extension.get(taskId), /not found/i);
      await assert.rejects(denied.extension.cancel(taskId), /not found/i);
    }
    await killChild();

    const replacement = await connect(owner, 'recover');
    assert.notEqual(replacement.transport.pid, dead);
    const candidate = await observeNativeTask(replacement.extension, id, { validateResult: valid });
    assert.equal(candidate.state, 'candidate');
    assert.deepEqual(candidate.result, { ...result, resultType: 'complete' });
    assert.equal((await replacement.extension.get(cid)).status, 'cancelled');
    await killChild();

    const again = await connect(owner, 'recover');
    assert.equal((await observeNativeTask(again.extension, id, { validateResult: valid })).state, 'candidate');
    assert.equal((await again.extension.get(cid)).status, 'cancelled');
    await killChild();
    const reader = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(reader.prepare('SELECT count(*) AS n FROM task').get().n, 2);
      assert.deepEqual(reader.prepare('SELECT task_id FROM effect').all().map(r => r.task_id), [id]);
    } finally {
      reader.close();
    }
    console.log(JSON.stringify({ status: 'passed', scope: 'isolated SQLite synthetic effect',
      killed_original_server: true, replacement_same_task: true, candidate_only: true,
      second_replacement_no_replay: true, foreign_principal_denied: true,
      cancelled_task_retained_no_effect: true, tool_submissions: 2, effects: 1 }));
  } finally {
    if (active) await active.client.close();
    await rm(directory, { recursive: true, force: true });
  }
}
