// T1 transport adapter for the pinned MCP Tasks extension (2026-07-28).
// The owning caller must authenticate the server, authorize the operation,
// persist the exact server/task binding, and independently accept/release results.
// This module cannot submit tools, answer elicitation, or release an artifact.
const terminal = new Set(['completed', 'failed', 'cancelled']);
const statuses = new Set(['working', 'input_required', ...terminal]);
const hold = (taskId, reason) => ({ taskId, state: 'held', reason });

function boundedSignal(timeoutMs, signal) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000)
    throw new RangeError('timeoutMs must be 1..60000');
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function checkBinding(taskId, task) {
  if (!task || task.taskId !== taskId || !statuses.has(task.status))
    throw new Error('task binding or status mismatch');
}

function checkArguments(taskId, validateResult) {
  if (typeof taskId !== 'string' || !taskId.trim() || typeof validateResult !== 'function')
    throw new TypeError('exact taskId and synchronous validator required');
}

// This deliberately uses the SDK's native waitFor, not a parallel polling
// implementation. A caller can reobserve the same stored ID after interruption.
export async function observeNativeTask(extension, taskId, {
  timeoutMs = 15_000, signal, validateResult, onStatus = () => {},
} = {}) {
  checkArguments(taskId, validateResult);
  const bounded = boundedSignal(timeoutMs, signal);
  let reason = 'readback_uncertain';
  try {
    bounded.throwIfAborted();
    const task = await extension.waitFor(taskId, {
      signal: bounded,
      onUpdate(snapshot) {
        reason = 'binding_or_status_invalid';
        checkBinding(taskId, snapshot);
        if (snapshot.status === 'input_required') {
          reason = 'input_requires_owner';
          throw new Error(reason);
        }
        reason = 'observer_failed';
        onStatus({ taskId, state: snapshot.status });
        reason = 'readback_uncertain';
      },
    });
    bounded.throwIfAborted();
    reason = 'binding_or_status_invalid';
    checkBinding(taskId, task);
    if (!terminal.has(task.status)) return hold(taskId, reason);
    if (task.status !== 'completed') return { taskId, state: task.status };
    reason = 'result_invalid';
    if (task.result == null || task.result.isError === true) return hold(taskId, reason);
    const valid = validateResult(task.result);
    // A mistakenly asynchronous validator must not create an unhandled rejection.
    if (valid && typeof valid.then === 'function') {
      void Promise.resolve(valid).catch(() => {});
      return hold(taskId, reason);
    }
    if (valid !== true) return hold(taskId, reason);
    // A provider result is a candidate, never acceptance or a delivered receipt.
    return { taskId, state: 'candidate', result: task.result };
  } catch {
    return hold(taskId, bounded.aborted ? 'observation_interrupted' : reason);
  }
}

// Cancellation acknowledgement is not terminal evidence. Never resubmit the
// original tool after cancellation or an uncertain acknowledgement.
export async function requestNativeCancellation(extension, taskId, options = {}) {
  const { timeoutMs = 15_000, signal, validateResult } = options;
  checkArguments(taskId, validateResult);
  const bounded = boundedSignal(timeoutMs, signal);
  try {
    bounded.throwIfAborted();
    await extension.cancel(taskId, { signal: bounded });
  } catch {
    return hold(taskId, 'cancel_ack_uncertain');
  }
  return observeNativeTask(extension, taskId, { ...options, signal: bounded });
}
