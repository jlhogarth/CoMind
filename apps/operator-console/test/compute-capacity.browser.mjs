import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3229';
const app = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3229'],
  { stdio: 'inherit' },
);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (let i = 0; i < 50; i++) {
    if (app.exitCode !== null) throw Error('Test server exited');
    if (
      await fetch(origin).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await wait(400);
  }
  const fixture = {
    observations: [
      {
        plan: 'Test plan',
        monthlyUsd: 100,
        personalCredits: 20,
        personalReload: 'unknown',
        apiReload: 'unknown',
        apiNote: 'Test evidence',
        current: {
          remainingPct: 62,
          sourceRef: 'test',
          accountRef: 'fixture',
          windowRef: 'period',
          refreshAt: '2026-12-08T10:00:00Z',
          observedAt: '2026-12-01T10:00:00Z',
        },
        savedResets: 0,
        awaitingResetReadback: false,
      },
    ],
    weeks: [],
  };
  for (const width of [390, 1360]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.goto(origin);
    await page.getByRole('link', { name: 'Compute capacity', exact: true }).first().click();
    await page.getByText('Waiting for a private snapshot').waitFor();
    await page
      .locator('input[type=file]')
      .setInputFiles({
        name: 'test.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(fixture)),
      });
    await page.getByText('62% weekly capacity left').waitFor();
    await page.getByText(/Fits the capacity policy/).waitFor();
    await page.getByLabel('Remaining %').fill('10');
    await page.getByText(/Hold · reserve/).waitFor();
    await page.getByLabel('Priority').selectOption('acceptance');
    await page.getByText(/Fits the capacity policy/).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  }
  console.log('PASS desktop and phone, home navigation, private load, reserve and acceptance decisions');
} finally {
  await browser.close();
  app.kill('SIGTERM');
}
