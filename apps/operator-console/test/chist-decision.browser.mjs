// Run against a local history-enabled build with synthetic public configuration.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:3128";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const approval = "I approve the staged rollout because it preserves provenance.";
  const nodes = [
    { nodeId: "owner", parentId: null, messageId: "m1", role: "user", text: approval },
    { nodeId: "recap", parentId: "owner", messageId: "m2", role: "assistant",
      text: "We chose to cancel the staged rollout plan." },
  ];
  const alternate = { ...nodes[0], nodeId: "alternate", text: "If we decided to delete the archive, we would lose provenance." };
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== "/api/chist/history") return route.continue();
    const intent = route.request().postDataJSON();
    const match = { conversationId: "fixture", title: "Synthetic decision history", messageCount: 3 };
    const selectedBranch = intent.branch ?? "recap";
    const json = "search" in intent ? { matches: [match], more: false, conversationCount: 1 } :
      { ...match, importId: "fixture", certifiedAt: "2026-12-06", attachmentCount: 0, topologyHash: "synthetic",
        selectedBranch, branches: [{ id: "recap", active: true }, { id: "alternate", active: false }],
        nodes: selectedBranch === "recap" ? nodes : [alternate] };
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
  await page.getByLabel("Archived branch").selectOption("alternate");
  await askBranch();
  await log.getByText("No explicit owner decision", { exact: false }).waitFor();
  assert.equal(await log.locator("a, blockquote").count(), 0);
  console.log("PASS 390px synthetic branch continuation, both source links, branch switch and abstention");
} finally {
  await browser.close();
}
