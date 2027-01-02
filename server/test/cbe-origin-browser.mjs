// Offline browser contract. All requests are intercepted before navigation.
import { chromium } from 'playwright';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { readVisibleOrigin } from '../dist/browser-executor/capture-origin.js';
import { handoffResponseObserved } from '../dist/browser-executor/chatgpt-handoff.js';

const browser = await chromium.launch({ executablePath: process.env.CBE_TEST_CHROMIUM });
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const target = 'https://chatgpt.com/c/' + randomUUID();
  const prior = randomUUID(), assistant = randomUUID(), user = randomUUID();
  const row = (role, id, text) =>
    '<div data-message-author-role="'+role+'" data-message-id="'+id+'">'+text+'</div>';
  const html = '<button data-testid="accounts-profile-button">Account</button>'+
    row('user',prior,'Earlier request')+row('assistant',assistant,'Done')+
    row('user',user,'Calculate   13 + 8');
  await page.route('**/*', route => route.request().url() === target
    ? route.fulfill({contentType:'text/html',body:html}) : route.abort());
  await page.goto(target);
  const captured = await readVisibleOrigin(page,target);
  assert.deepEqual(captured,{userMessageId:user,previousUserMessageId:prior,conversationUrl:target,
    baselineAssistantMessageId:assistant,digest:createHash('sha256').update('Calculate 13 + 8').digest('hex')});
  await assert.rejects(readVisibleOrigin(page,target+'x'),/wrong_thread/);
  const marker = 'Recovery ID: '+randomUUID();
  const evidence = {recoveryMarker:marker,message:marker};
  const returned = html + row('user',randomUUID(),marker);
  await page.setContent(returned);
  assert.equal(await page.evaluate(handoffResponseObserved,evidence),false);
  const reply = returned + row('assistant',randomUUID(),'21');
  await page.setContent(reply);
  assert.equal(await page.evaluate(handoffResponseObserved,evidence),true);
  assert.equal(await page.locator('[data-message-author-role=assistant]').last().innerText(),'21');
  await page.setContent(reply + row('user',randomUUID(),marker));
  assert.equal(await page.evaluate(handoffResponseObserved,evidence),false);
  await page.setContent(html.replace(user,''));
  await assert.rejects(readVisibleOrigin(page,target));
  console.log('PASS isolated rendered origin, missing identity, wrong destination, absent reply, exact reply and duplicate refusal');
} finally { await browser.close(); }
