import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';

export async function openReplayBrowser(t, consoleOrigin, target) {
  const consoleUrl = new URL(consoleOrigin);
  if (consoleUrl.origin !== consoleOrigin || consoleUrl.protocol !== 'http:' || consoleUrl.hostname !== '127.0.0.1') {
    throw new Error('The replay browser requires an isolated loopback Console.');
  }
  const executablePath = process.env.CFR_002D_CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { defaultBrowserType, ...device } = devices['iPhone 15'];
  const context = await browser.newContext(device);
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const attempts = [];
  let session;
  await context.route(consoleOrigin + '/api/cfr-002d/**', async route => {
    const url = new URL(route.request().url());
    attempts.push(url.searchParams.get('after'));
    try {
      const response = await fetch(session.origin + url.pathname + url.search, {
        headers: { Authorization: 'Bearer ' + session.token },
        redirect: 'error', signal: AbortSignal.timeout(4000),
      });
      await route.fulfill({
        status: response.status,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'private, no-store' },
        body: await response.text(),
      });
    } catch {
      await route.abort('failed');
    }
  });
  const query = new URLSearchParams({
    replayConversationId: target.conversationId,
    replayGenerationId: target.generationId,
  });
  await page.goto(consoleOrigin + '/conversations?' + query);
  await page.getByRole('heading', { name: 'Saved response' }).waitFor();
  const events = page.getByRole('list', { name: 'Saved events' }).getByRole('listitem');
  return {
    useSession(origin, token) { session = { origin, token }; },
    async read(label, message, count) {
      await page.getByRole('button', { name: label }).tap();
      await page.getByRole('status').getByText(message, { exact: true }).waitFor();
      assert.equal(await events.count(), count);
    },
    async contents() { return events.allTextContents(); },
    async reload() { await page.reload(); },
    async verify() {
      assert.deepEqual(attempts, ['0', '1', '1', '3', '3', '0']);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth), true);
      t.diagnostic(`Console browser ${browser.version()}, iPhone 15 touch profile. Six requests exercised owner read, reader outage, resumed receipt, caught-up replay, cross-owner denial and authenticated reload.`);
    },
  };
}
