type BranchMessage = {
  nodeId: string;
  messageId: string | null;
  role: string | null;
  text: string;
};

type Citation = { nodeId: string; excerpt: string };

export type BranchAnswer = {
  decision: Citation;
  rationale: Citation | null;
};

const decisionCue = /\b(?:we (?:decided|agreed|chose|selected|approved|settled on)|i (?:decided|agreed|chose|selected|approved)|the (?:decision|choice) (?:is|was)|(?:final )?decision\s*:)/i;
const rationaleCue = /\b(?:because\b|(?:rationale|reason|why)\s*:)/i;
const genericWords = new Set(
  "about and are branch can choice chosen conversation decide decided decision did does for from give have how made on our please tell that the this was were what which why with would you".split(" "),
);

function questionTerms(question: string): string[] {
  return [...new Set((question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => word.length >= 3 && !genericWords.has(word)))];
}

function messageLines(text: string): string[] {
  return text.replace(/```[\s\S]*?(?:```|$)/g, "")
    .split(/\n+|(?<=[.!?])\s+/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith(">"));
}

export function answerFromBranch(question: string, nodes: readonly BranchMessage[]): BranchAnswer | null {
  const terms = questionTerms(question);
  let best: { answer: BranchAnswer; matches: number; owner: boolean } | null = null;

  for (const node of nodes) {
    if (!node.messageId || (node.role !== "user" && node.role !== "assistant")) continue;
    const lines = messageLines(node.text);
    for (const [index, line] of lines.entries()) {
      if (!decisionCue.test(line) || line.endsWith("?")) continue;
      const next = lines[index + 1];
      const reason = rationaleCue.test(line) ? line : next && rationaleCue.test(next) && !decisionCue.test(next) ? next : null;
      const evidence = new Set(((line + " " + (reason ?? "")).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));
      const matches = terms.filter(term => evidence.has(term)).length;
      if (terms.length && matches === 0) continue;
      const owner = node.role === "user";
      if (best && (best.matches > matches || (best.matches === matches && best.owner && !owner))) continue;
      best = {
        answer: {
          decision: { nodeId: node.nodeId, excerpt: line },
          rationale: reason ? { nodeId: node.nodeId, excerpt: reason } : null,
        },
        matches,
        owner,
      };
    }
  }
  return best?.answer ?? null;
}
