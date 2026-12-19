import assert from "node:assert/strict";
import test from "node:test";
import { answerBranchQuestion, answerFromBranch } from "../src/lib/chist/branch-answer";

const owner = (nodeId: string, text: string, role = "user") => ({
  nodeId, messageId: "m-" + nodeId, role, text,
});
const ask = "What did we decide and why?";
const rollout = "What did we decide about the staged rollout plan?";
const staged = owner("stage", "I approve the staged rollout");
const older = owner("old", "We chose the staged rollout plan because support is ready.");
const newer = owner("new", "We chose an immediate rollout.");
const billing = owner("billing", "We approved billing.");
const recap = owner("recap", "We decided against the staged rollout plan.", "assistant");

function check(name: string, nodes: ReturnType<typeof owner>[], question: string,
  expected: ReturnType<typeof owner> | null, reason: string | null = null,
  excerpt = expected?.text) {
  test(name, () => {
    const answer = answerFromBranch(question, nodes);
    assert.deepEqual(answer, expected ? {
      decision: { nodeId: expected.nodeId, excerpt },
      rationale: reason ? { nodeId: expected.nodeId, excerpt: reason } : null,
    } : null);
    for (const citation of [answer?.decision, answer?.rationale]) {
      if (citation) assert.ok(nodes.some(n => n.nodeId === citation.nodeId && n.text.includes(citation.excerpt)));
    }
  });
}
check("present-tense owner approval", [staged], rollout, staged);
const rejection = owner("reject", "I reject the staged rollout");
const decline = owner("decline", "We decline the staged rollout");
check("present-tense owner rejection takes precedence over prior approval", [staged, rejection], rollout, rejection);
check("present-tense owner decline takes precedence over prior approval", [staged, decline], rollout, decline);
check("conditional owner rejection preserves prior approval",
  [staged, owner("conditional-reject", "I reject the staged rollout if costs rise.")], rollout, staged);
check("assistant rejection preserves prior owner approval",
  [staged, owner("reported-reject", rejection.text, "assistant")], rollout, staged);
check("conditional decision", [owner("if", "If we decided to delete the archive, we would lose provenance")], ask, null);
check("keyword-rich contradictory recap", [staged, recap], rollout, staged);
check("recap alone", [recap], ask, null);
check("suffix condition", [owner("if", "I approve the rollout if legal agrees.")], ask, null);
check("reported speech", [owner("report", 'Sam said “We approved the rollout.”')], ask, null);
check("owner question", [owner("q", "We approved the rollout?")], ask, null);
check("hypothetical object", [owner("u", "We decided that if we approved the rollout, it would be risky.")], ask, null);
check("multisentence Markdown quote", [owner("q", "> Just an example. We chose the rollout.")], ask, null);
check("fenced example", [owner("code", "~~~text\nWe approved the rollout.\n~~~")], ask, null);
check("newest same-topic choice beats stale keywords", [older, newer], rollout, newer);
check("later unrelated decision", [older, billing], rollout, older, older.text);
check("latest decision on open question", [older, billing], ask, billing);
const replacement = owner("replace", "I replace the staged rollout plan with a pilot.");
check("named replacement", [older, replacement], rollout, replacement);
const withdrawn = owner("withdraw", "I withdraw approval for the staged rollout plan.");
check("withdrawn approval", [older, withdrawn], rollout, null);
check("withdrawal preserves independent decision", [billing, older, withdrawn], ask, billing);
check("later reapproval", [older, withdrawn, staged], rollout, staged);
check("sibling path A", [billing, older], rollout, older, older.text);
check("sibling path B", [billing, newer], rollout, newer);
check("absent on sibling", [billing], rollout, null);
check("unrelated question", [older], "What did we decide about payroll?", null);
check("missing message ID", [{ ...older, messageId: "" }], ask, null);
const reasoned = owner("reason", "We approved the rollout. Reason: support is ready.");
check("adjacent explicit rationale", [reasoned], ask, reasoned, "Reason: support is ready.", "We approved the rollout.");
check("assistant cannot supply rationale", [newer, owner("reason", "Because we need speed.", "assistant")], ask, newer);
const interrupted = owner("split", "We approved the rollout.\n> another discussion\nReason: unrelated.");
check("quoted interruption breaks rationale adjacency", [interrupted], ask, interrupted, null, "We approved the rollout.");
const withheld = owner("pending", "We decided whether to approve the rollout.");
check("unresolved choice", [withheld], ask, null);
check("governed authority requires a separate record", [older], "Was the rollout approval signed?", null);
check("historical cutoff requires additional evidence", [older, newer], "What was the rollout decision as of Monday?", null);
check("generic plan keyword cannot override topic", [older], "What about the payroll plan?", null);
check("empty input", [older], "", null);
check("same node chronological choice", [owner("both", "We chose a staged rollout. We chose a pilot rollout.")],
  rollout, owner("both", ""), null, "We chose a pilot rollout.");
const past = owner("past", "We approved a staged rollout because capacity is limited.");
check("original keyword-rich contradictory recap", [past, recap], rollout, past, past.text);
check("withdrawn old choice cannot reappear after replacement", [older, replacement,
  owner("stop", "I revoke approval for a pilot.")], rollout, null);
check("unresolved decision label", [owner("pending", "Decision: Undecided.")], ask, null);
check("no longer approved", [older, owner("stop", "I no longer approve the staged rollout plan.")], rollout, null);

const approvedRollout = owner("approved-rollout", "We approved the rollout.");
const rolloutQuestion = "What did we decide about rollout?";
for (const text of [
  "I withdraw approval for the rollout because we do not know whether support is ready.",
  "We revoke our approval of the rollout because support might be unavailable.",
  "I no longer approve the rollout because we are unsure if support is ready.",
]) {
  check(text, [approvedRollout, owner("withdrawal", text)], rolloutQuestion, null);
}
for (const text of [
  "If support is unavailable, I withdraw approval for the rollout.",
  "I withdraw approval for the rollout unless support is ready because capacity might change.",
  "I might withdraw approval for the rollout because support is unavailable.",
  "I withdraw approval for the rollout because support might be unavailable?",
]) {
  check(text, [approvedRollout, owner("conditional", text)], rolloutQuestion, approvedRollout);
}
const us = owner("us", "We approved US deployment.");
for (const id of ["EU", "UK", "AI", "S3"]) {
  const selected = owner(id, `We rejected ${id} deployment.`);
  check(`specific ${id}`, [selected, us], `What did we decide about ${id}?`, selected);
  check(`mixed-case ${id} with shared noun`, [selected, us],
    `What did we decide about ${id.toLowerCase()} deployment?`, selected);
  check(`absent ${id}`, [us], `What did we decide about ${id} deployment?`, null);
}
check("generic short question words", [older, billing], "Do we have a decision on this?", billing);
check("topic in rationale alone", [owner("us", "We approved US deployment because EU is pending.")],
  "What did we decide about EU?", null);
check("us as the audience of a generic question", [older, billing], "Tell us what we decided.", billing);
check("US as the subject of a question", [us, billing], "Tell us what we decided about US.", us);

const merge = owner("merge", "I approve the T3 merge of PR #134.");
const laterMerge = owner("later-merge", "I approve the T3 merge of PR #135.");
check("shared merge wording cannot substitute a different PR", [merge], "T3 merge of PR #135?", null);
check("unseen long PR number abstains", [merge], "T3 merge of PR #99999?", null);
check("exact PR survives a newer similar merge", [merge, laterMerge], "T3 merge of PR #134?", merge);
check("number alone selects the exact decision", [merge, laterMerge], "#134?", merge);
check("unrelated issue number cannot satisfy PR reference",
  [owner("linked", "I approve the T3 merge of PR #134 for issue #135.")], "T3 merge of PR #135?", null);

test("acronym questions use only this branch and never turn assistant definitions into decisions", () => {
  const source = owner("definition", "**AIMS means Artificial Intelligence Management System.** More context.", "assistant");
  const question = "In very brief- what does AIMS stand for?";
  assert.deepEqual(answerBranchQuestion(question, [source]).definition?.sources, [
    { nodeId: "definition", role: "assistant", excerpt: "Artificial Intelligence Management System" },
  ]);
  assert.deepEqual(answerBranchQuestion(question, [owner("other", "I approve the AIMS policy.")]).definition?.sources, []);
  assert.equal(answerBranchQuestion("What did we approve about AIMS?", [source]).answer, null);
});

test("different explicit expansions retain both sources", () => {
  const result = answerBranchQuestion("What does ABC mean?", [
    owner("one", "Alpha Beta Charlie (ABC)"),
    owner("two", "ABC stands for Another Branch Choice.", "assistant"),
  ]);
  assert.deepEqual(result.definition?.sources.map(source => source.nodeId), ["one", "two"]);
});

test("brief definition questions resolve the same source without displacing short decision topics", () => {
  const source = owner("definition", "AIMS means Artificial Intelligence Management System.", "assistant");
  for (const query of ["What is AIMS?", "AIMS?", "What’s AIMS?", "What does the acronym AIMS stand for in this policy?"]) {
    assert.equal(answerBranchQuestion(query, [source]).definition?.sources[0].nodeId, source.nodeId);
  }
  assert.equal(answerBranchQuestion("EU?", [owner("eu", "We approved EU deployment.")]).answer?.decision.nodeId, "eu");
});
