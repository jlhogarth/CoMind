import assert from "node:assert/strict";
import test from "node:test";
import { answerFromBranch } from "../src/lib/chist/branch-answer";

function note(nodeId: string, text: string, role = "user") {
  return { nodeId, messageId: "message-" + nodeId, role, text };
}

test("the same question uses only evidence supplied by the selected branch", () => {
  const ancestor = note("ancestor", "Which deployment approach should we choose?");
  const active = note("active", "We decided to stage the rollout because it limits disruption.");
  const alternate = note("alternate", "We decided to keep the existing rollout. Rationale: support needs more time.");
  const question = "What did we decide and why?";

  const activeAnswer = answerFromBranch(question, [ancestor, active]);
  const alternateAnswer = answerFromBranch(question, [ancestor, alternate]);
  assert.deepEqual(activeAnswer, {
    decision: { nodeId: "active", excerpt: active.text },
    rationale: { nodeId: "active", excerpt: active.text },
  });
  assert.deepEqual(alternateAnswer, {
    decision: { nodeId: "alternate", excerpt: "We decided to keep the existing rollout." },
    rationale: { nodeId: "alternate", excerpt: "Rationale: support needs more time." },
  });
});

test("owner evidence wins ties and a topical question ignores unrelated decisions", () => {
  const owner = note("owner", "We chose the rollout plan.");
  const recap = note("recap", "We chose a different rollout plan.", "assistant");
  assert.equal(answerFromBranch("What did we decide about the rollout?", [owner, recap])?.decision.nodeId, "owner");
  assert.equal(answerFromBranch("What did we decide about billing?", [owner, recap]), null);
});

test("missing decision and missing rationale remain explicit", () => {
  const hypothetical = note("question", "Have we decided to move to a new region?");
  const quotes = note("quote", "> We decided to change the region.\n```\nDecision: discard the history.\n```");
  const system = note("system", "Decision: reset scope.", "system");
  assert.equal(answerFromBranch("What did we decide?", [hypothetical, quotes, system]), null);
  assert.deepEqual(answerFromBranch("What did we decide?", [note("owner", "We chose the current version.")]), {
    decision: { nodeId: "owner", excerpt: "We chose the current version." },
    rationale: null,
  });
});
