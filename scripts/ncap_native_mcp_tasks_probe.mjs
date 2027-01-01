// Official MCP 2026-07-28 Tasks extension, isolated child (no public server).
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { InMemoryTaskStore, TasksExtension } from '@modelcontextprotocol/server/ext/tasks';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { TasksClientExtension } from '@modelcontextprotocol/client/ext/tasks';
import * as z from 'zod/v4';
import { observeNativeTask, requestNativeCancellation } from './ncap_native_mcp_adapter.mjs';

if (process.argv[2] === 'server') {
  const directory = process.argv[3];
  const store = new InMemoryTaskStore();
  await serveStdio(() => {
    const extension = new TasksExtension(store);
    const server = new McpServer({ name: 'comind-test-tasks', version: '1.0.0' },
      { extensions: [extension] });
    server.registerTool('bounded_test_work', {
      description: 'Write one isolated, synthetic receipt unless cancelled.',
      inputSchema: z.object({ marker: z.enum(['complete', 'cancel']), durationMs: z.number().int().min(100).max(4000) }),
    }, async ({ marker, durationMs }, ctx) => {
      const task = await extension.create(ctx, { ttlMs: 60000, pollIntervalMs: 150 });
      const handle = store.handle(task.taskId);
      void (async () => {
        try {
          await delay(durationMs, undefined, { signal: handle.signal });
          if (handle.signal.aborted) return;
          await writeFile(join(directory, marker), marker, { flag: 'wx' });
          await handle.complete({ content: [{ type: 'text', text: marker }] });
        } catch (error) {
          if (!handle.signal.aborted)
            await handle.complete({ content: [{ type: 'text', text: 'test error' }], isError: true });
        }
      })();
      return task;
    });
    return server;
  });
} else {
  const directory = await mkdtemp(join(tmpdir(), 'comind-native-tasks-'));
  const extension = new TasksClientExtension();
  const client = new Client({ name: 'comind-task-probe', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' }, extensions: [extension] });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(import.meta.url), 'server', directory] });
  try {
    await client.connect(transport);
    const start = await extension.callTool({ name: 'bounded_test_work',
      arguments: { marker: 'complete', durationMs: 1200 } });
    assert.equal(start.kind, 'task');
    const id = start.task.taskId;
    assert.equal((await extension.get(id)).status, 'working');
    const validateResult = result => result.content?.length === 1 && result.content[0].type === 'text' && result.content[0].text === 'complete';
    const interruption = new AbortController();
    const interrupted = await observeNativeTask(extension, id, {
      validateResult, signal: interruption.signal,
      onStatus: status => { if (status.state === 'working') interruption.abort(); },
    });
    assert.equal(interrupted.reason, 'observation_interrupted');
    const progress = [];
    const done = await observeNativeTask(extension, id, { validateResult, onStatus: s => progress.push(s.state) });
    assert.equal(done.state, 'candidate');
    assert.equal(progress.at(-1), 'completed');
    assert.equal(done.result.content[0].text, 'complete');
    assert.equal(await readFile(join(directory, 'complete'), 'utf8'), 'complete');
    assert.deepEqual((await extension.get(id)).result, done.result);
    const cancellable = await extension.callTool({ name: 'bounded_test_work',
      arguments: { marker: 'cancel', durationMs: 3000 } });
    assert.equal(cancellable.kind, 'task');
    const cid = cancellable.task.taskId;
    assert.notEqual(cid, id);
    assert.equal((await extension.get(cid)).status, 'working');
    const cancelled = await requestNativeCancellation(extension, cid, { validateResult });
    assert.equal(cancelled.state, 'cancelled');
    assert.equal((await extension.get(cid)).status, 'cancelled');
    // Wait longer than the original task duration. Cancellation must stop the effect.
    await delay(3200);
    assert.equal((await extension.get(cid)).status, 'cancelled');
    await assert.rejects(access(join(directory, 'cancel')), { code: 'ENOENT' });
    await extension.cancel(cid);
    assert.equal((await extension.get(cid)).status, 'cancelled');
    console.log(JSON.stringify({ status: 'passed', protocol: '2026-07-28',
      scope: 'SDK child process local Test', completion: true, result_readback: true,
      cancellation: true, no_post_cancel_effect: true, replay_idempotent: true,
      adapter_candidate_only: true, interrupted_observation_reattached: true, terminal_status_observed: true }));
  } finally {
    await client.close();
    await rm(directory, { recursive: true, force: true });
  }
}
