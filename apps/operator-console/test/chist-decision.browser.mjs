// Run against a local history-enabled build with synthetic public configuration.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:3128";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const approval = "I approve the staged rollout because it preserves provenance.";
  const nodes = [
    { nodeId: "owner", parentId: null, messageId: "m1", role: "user", text: approval, createdAt: "2026-10-26T20:49:24Z" },
    { nodeId: "recap", parentId: "owner", messageId: "m2", role: "assistant",
      text: "We chose to cancel the staged rollout plan.\n**AIMS means Artificial Intelligence Management System.** For CoMind, this is a governance framework." },
  ];
  const alternate = { ...nodes[0], nodeId: "alternate", text: "If we decided to delete the archive, we would lose provenance." };
  const eu = { ...nodes[0], nodeId: "eu", messageId: "eu", text: "We approved EU deployment." };
  const uk = { ...eu, nodeId: "uk", messageId: "uk", parentId: "eu", text: "We approved UK deployment." };
  const revoke = "I withdraw approval for EU deployment because costs might rise.";
  const condition = "If the audit fails, I withdraw approval for UK deployment.";
  const acts = { ...uk, nodeId: "acts", messageId: "acts", parentId: "uk", text: revoke + " " + condition };
  const recap = { ...acts, role: "assistant", nodeId: "a", messageId: "a", parentId: "acts", text: "Both approvals were withdrawn." };
  const sibling = { ...acts, nodeId: "b", messageId: "b", parentId: "uk", text: "> I withdraw approval for EU deployment." };
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== "/api/chist/history") return route.continue();
    const intent = route.request().postDataJSON();
    const match = { conversationId: "fixture", title: "Synthetic decision history", messageCount: 3 };
    const selectedBranch = intent.branch ?? "recap";
    const json = "search" in intent ? { matches: [match, { ...match, conversationId: "other", title: "Other result" }], more: false, conversationCount: 2 } :
      { ...match, importId: "fixture", certifiedAt: "2026-12-06", attachmentCount: 0, topologyHash: "synthetic", archiveHash: "archive", sourceHash: "source",
        selectedBranch, branches: [{ id: "recap", active: true }, { id: "alternate", active: false }, { id: "a", active: false }, { id: "b", active: false }],
        nodes: selectedBranch === "recap" ? nodes : selectedBranch === "a" ? [eu, uk, acts, recap] : selectedBranch === "b" ? [eu, uk, sibling] : [alternate] };
    return route.fulfill({ json });
  });
  await page.addInitScript(() => {
    const expires_at = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem("sb-sbgfuanxiqepcoboxzcl-auth-token", JSON.stringify({
      access_token: "synthetic", refresh_token: "synthetic", token_type: "bearer",
      expires_at, expires_in: 3600, user: { id: "synthetic-owner" },
    }));
  });
  await page.goto(origin + "/conversations/history");
  await page.getByRole("button", { name: "Search history" }).click();
  await page.getByRole("button", { name: "Synthetic decision history" }).click();
  await page.getByRole("heading", { name: "Synthetic decision history" }).waitFor();
  const other = page.getByRole("button", { name: "Other result" });
  assert.equal(await other.isVisible(), false);
  await page.getByRole("button", { name: "Show results (2)" }).click();
  assert.ok(await other.isVisible());
  await page.getByText("Historical conversation", { exact: true }).waitFor();
  assert.match(await page.locator("time").first().innerText(), /Oct 26, 2026.*4:49 PM EDT/);
  async function askBranch() {
    await page.getByRole("button", { name: "Continue from this branch" }).click();
    await page.getByLabel("Ask about a decision").fill("What did we decide about the staged rollout plan?");
    await page.getByRole("button", { name: "Ask branch" }).click();
  }
  await askBranch();
  const log = page.getByRole("log");
  assert.equal(await log.locator("blockquote").textContent(), approval);
  for (const name of ["Open decision source", "Open rationale source"]) {
    await log.getByRole("link", { name }).click();
    assert.equal(new URL(page.url()).hash, "#archived-message-owner");
    assert.equal(await page.locator(":target p").textContent(), approval);
  }
  await page.getByRole("link", { name: "Back to questions" }).click();
  assert.equal(await other.isVisible(), false);
  await page.getByRole("button", { name: "Show results (2)" }).click();
  const followup = "What did we decide about billing?";
  await page.getByLabel("Ask about a decision").fill(followup);
  await page.getByRole("button", { name: "Ask branch" }).click();
  const newest = log.locator("article").last();
  await newest.getByText(followup, { exact: true }).waitFor();
  await newest.getByText("No explicit owner decision", { exact: false }).waitFor();
  await page.waitForSelector("article:focus");
  assert.equal(await log.locator("article").count(), 2);
  assert.equal(await other.isVisible(), false);
  const box = await newest.boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= 844);
  const definitionQuestion = "In very brief- what does AIMS stand for?";
  await page.getByLabel("Ask about a decision").fill(definitionQuestion);
  await page.getByRole("button", { name: "Ask branch" }).click();
  await newest.getByText("Artificial Intelligence Management System", { exact: true }).waitFor();
  await newest.getByRole("link", { name: "Open definition source" }).click();
  assert.equal(new URL(page.url()).hash, "#archived-message-recap");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save conversation" }).click();
  const saved = await readFile(await (await download).path(), "utf8");
  assert.ok(saved.includes(approval) && saved.includes(followup));
  assert.ok(!saved.includes("access_token") && !saved.includes(recap.text));
  await page.reload();
  const open = page.getByLabel("Open saved conversation");
  const file = { name: "branch.txt", mimeType: "text/plain", buffer: Buffer.from(saved) };
  await open.setInputFiles({ ...file, buffer: Buffer.from(saved.replace(approval, "Changed answer")) });
  await page.getByText("The file differs", { exact: false }).waitFor();
  assert.equal(await log.count(), 0);
  await open.setInputFiles(file);
  await newest.getByText(definitionQuestion, { exact: true }).waitFor();
  assert.equal(await log.locator("article").count(), 3);
  await log.getByRole("link", { name: "Open decision source" }).click();
  assert.equal(await page.locator(":target p").textContent(), approval);
  await page.getByLabel("Ask about a decision").fill("What did we decide?");
  await page.getByRole("button", { name: "Ask branch" }).click();
  await log.locator("article").nth(3).waitFor();
  console.log("PASS save, edited answer rejection, reload, source and continuation");
  await page.getByRole("button", { name: "Define AIMS" }).click();
  await newest.getByText("What does AIMS stand for?", { exact: true }).waitFor();
  await newest.getByText("Artificial Intelligence Management System", { exact: true }).waitFor();
  await page.getByLabel("Archived branch").selectOption("alternate");
  await askBranch();
  await log.getByText("No explicit owner decision", { exact: false }).waitFor();
  assert.equal(await log.locator("a, blockquote").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Define AIMS" }).count(), 0);
  const observed = {};
  async function inspect(branch, topic, expected) {
    await page.getByLabel("Archived branch").selectOption(branch);
    const start = page.getByRole("button", { name: "Continue from this branch" });
    if (await start.isVisible()) await start.click();
    await page.getByLabel("Ask about a decision").fill("What did we decide about " + topic + " deployment?");
    await page.getByRole("button", {name: "Ask branch"}).click();
    const turn = log.locator("article").last();
    await turn.getByText("What did we decide about " + topic + " deployment?", {exact:true}).waitFor();
    observed[branch + "/" + topic] = await turn.locator("blockquote").allTextContents();
    assert.deepEqual(observed[branch + "/" + topic], expected.map(item => item[0]));
    for (const [excerpt, link, id] of expected) {
      await turn.getByRole("link", {name:link}).click();
      assert.equal(new URL(page.url()).hash, "#archived-message-" + id);
      assert.ok((await page.locator(":target p").textContent()).includes(excerpt));
    }
    if (!expected.length) await turn.getByText("No explicit owner decision", {exact:false}).waitFor();
  }
  await inspect("a","EU",[[revoke,"Open withdrawal source","acts"]]);
  await inspect("a","UK",[[uk.text,"Open decision source","uk"],[condition,"Open condition source","acts"]]);
  await inspect("a","S3",[]);
  await inspect("b","EU",[[eu.text,"Open decision source","eu"]]);
  await inspect("b","UK",[[uk.text,"Open decision source","uk"]]);
  console.log(JSON.stringify(observed));
  console.log("PASS 390px synthetic branch continuation, both source links, branch switch and abstention");
} finally {
  await browser.close();
}
