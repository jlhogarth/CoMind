import test from 'node:test';
import { existsSync } from 'node:fs';

const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
test('CFR-638 real mobile viewport reload and interrupted response recovery', {
  skip: !process.env.GITHUB_ACTIONS && !existsSync(chrome) && !process.env.CHROME_PATH,
  timeout: 90000
}, async () => {
  process.env.CHROME_PATH = chrome;
  await import('./cfr-chat-recovery.browser.mjs');
});
