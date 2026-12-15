import { proxyActivities, sleep } from '@temporalio/workflow';
import type { FoundryTerminalTestReceipt } from './foundry-test-terminal.js';

const { finishFoundryTestTask } = proxyActivities<{
  finishFoundryTestTask: () => Promise<FoundryTerminalTestReceipt>;
}>({
  heartbeatTimeout: '5s',
  startToCloseTimeout: '15s',
  scheduleToCloseTimeout: '45s',
  retry: { initialInterval: '1s', maximumAttempts: 2 },
});

export async function foundryTestTerminalWorkflow(): Promise<FoundryTerminalTestReceipt> {
  await sleep('1s');
  return finishFoundryTestTask();
}
