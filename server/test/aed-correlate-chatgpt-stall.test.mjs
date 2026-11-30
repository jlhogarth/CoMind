import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { correlateChatgptStall } from '../scripts/aed-correlate-chatgpt-stall.mjs';

const now = new Date('2026-11-30T04:30:00Z');
const before = minutes => new Date(+now - minutes * 60_000).toISOString();

function fixture() {
  const workKey = 'test-lane';
  const bindingEventId = randomUUID();
  const conversationId = randomUUID();
  const userMessageId = randomUUID();
  const assistantMessageId = randomUUID();
  const originRequestEventId = randomUUID();
  const conversationUrl = `https://chatgpt.com/c/${conversationId}`;
  const projectConversationUrl = `https://chatgpt.com/g/g-p-${'a'.repeat(32)}-test-project/c/${conversationId}`;
  const observation = (minutes, state) => ({ observationId: randomUUID(), observedAt: before(minutes),
    source: 'chatgpt_visible_readback', sourceRef: `test:read-${minutes}`, conversationId, bindingEventId,
    userMessageId, assistantMessageId, state, observedConversationUrl: projectConversationUrl });
  return {
    lane: { workKey, status: 'in_progress', observedAt: before(0), sourceRef: 'test:lane-read', actionable: true,
      dependenciesValid: true, waiting: false, blocked: false, mandatoryStop: false, activeLease: false,
      blocker: null, wakeCondition: null, events: [
        { id: randomUUID(), type: 'implementation_commit', at: before(10), verified: true, sourceRef: 'test:commit' },
        { id: randomUUID(), type: 'controller_heartbeat', at: before(1), verified: true, sourceRef: 'test:heartbeat' },
      ] },
    binding: { workKey, bindingEventId, externalConversationId: conversationId, executionSurface: 'chatgpt',
      status: 'active', registeredConversationUrl: conversationUrl },
    checkpoint: { eventId: randomUUID(), sourceRef: 'test:checkpoint', workKey, bindingEventId, conversationId,
      recordedAt: before(9), expectedProgressBy: before(5), userMessageId, baselineAssistantMessageId: assistantMessageId,
      originRequestEventId },
    originRequest: { eventId: originRequestEventId, sourceRef: 'test:origin', originatorRef: 'test:originator',
      capturedAt: before(12), source: 'chatgpt', workKey, bindingEventId, conversationId, userMessageId,
      observedConversationUrl: projectConversationUrl },
    observations: [observation(3, 'idle'), observation(1, 'idle')],
  };
}

test('joins an overdue work checkpoint to the exact independently observed unanswered turn without authorizing wake', () => {
  const input = fixture();
  const report = correlateChatgptStall(input, now);
  assert.equal(report.state, 'ready_for_observer_review');
  assert.equal(report.detection, 'missed_expected_reply_with_two_idle_reads');
  assert.equal(report.targetUrl, input.binding.registeredConversationUrl);
  assert.equal(report.lastVerifiedProgress.id, input.lane.events[0].id);
  assert.equal(report.originRequestEventId, input.originRequest.eventId);
  assert.equal(report.originatorRef, input.originRequest.originatorRef);
  assert.equal(report.userMessageId, input.originRequest.userMessageId);
  assert.equal(report.wakeAuthorized, false);
  assert.equal(correlateChatgptStall(input, now).candidateId, report.candidateId);
  input.observations[1].state = 'interrupted';
  assert.equal(correlateChatgptStall(input, now).detection, 'visible_interruption');
});

test('fails closed for missing observations, another thread, replayed evidence, and stale state', () => {
  for (const [mutate, reason] of [
    [f => { f.checkpoint = null; }, 'expected_progress_checkpoint_missing_or_unbound'],
    [f => { f.originRequest = null; }, 'origin_request_missing'],
    [f => { delete f.checkpoint.originRequestEventId; }, 'origin_request_missing'],
    [f => { f.originRequest.userMessageId = randomUUID(); }, 'origin_request_mismatch'],
    [f => { f.originRequest.observedConversationUrl = `https://chatgpt.com/c/${randomUUID()}`; }, 'origin_request_mismatch'],
    [f => { f.originRequest.capturedAt = before(8); }, 'origin_request_mismatch'],
    [f => { f.observations = []; }, 'fresh_exact_thread_readback_missing'],
    [f => { f.observations.forEach(o => { o.conversationId = randomUUID(); }); }, 'fresh_exact_thread_readback_missing'],
    [f => { f.observations[1].observedConversationUrl = `https://chatgpt.com/c/${randomUUID()}`; }, 'fresh_exact_thread_readback_missing'],
    [f => { delete f.observations[1].observedConversationUrl; }, 'fresh_exact_thread_readback_missing'],
    [f => { f.observations[0].sourceRef = f.observations[1].sourceRef; }, 'second_independent_idle_read_missing'],
    [f => { f.lane.observedAt = before(16); }, 'lane_readback_stale'],
  ]) {
    const input = fixture();
    mutate(input);
    const r = correlateChatgptStall(input, now);
    assert.equal(r.state, 'unverified');
    assert.equal(r.reason, reason);
    assert.equal(r.wakeAuthorized, false);
  }
});

test('suppresses a wake candidate for intentional waits, live lease, provider response activity or new verified progress', () => {
  for (const [mutate, reason] of [
    [f => { f.lane.wakeCondition = 'Test dependency'; }, 'waiting_for_wake_condition'],
    [f => { f.lane.activeLease = true; }, 'active_owner_lease'],
    [f => { f.observations[1].state = 'generating'; }, 'thread_has_new_or_active_work'],
    [f => { f.lane.events[1].type = 'acceptance_ci_advance'; }, 'verified_work_progress_since_checkpoint'],
  ]) {
    const input = fixture();
    mutate(input);
    const r = correlateChatgptStall(input, now);
    assert.equal(r.state, 'excluded');
    assert.equal(r.reason, reason);
    assert.equal(r.wakeAuthorized, false);
  }
});

test('reports directional text deltas without treating a flat completed thread as stalled', () => {
  const input = fixture();
  const [prior, latest] = input.observations;
  prior.activity = { basis: 'visible_chatgpt_text_codepoints', userCharacters: 10, assistantCharacters: 15,
    userMessages: 1, assistantMessages: 1 };
  latest.activity = { ...prior.activity, assistantCharacters: 25 };
  latest.state = 'completed';
  const report = correlateChatgptStall(input, now);
  assert.equal(report.state, 'excluded');
  assert.deepEqual(report.threadActivity.deltas, { userCharacters: 0, assistantCharacters: 10, userMessages: 0, assistantMessages: 0 });
  latest.activity.assistantCharacters = 15;
  assert.equal(correlateChatgptStall(input, now).state, 'excluded');
  assert.equal(correlateChatgptStall(input, now).threadActivity.deltas.assistantCharacters, 0);
  latest.activity.assistantCharacters = 5;
  assert.equal(correlateChatgptStall(input, now).threadActivity.deltas, null);
});
