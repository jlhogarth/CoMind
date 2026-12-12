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

// read_history delivers one authorized path in ancestor-to-leaf order.
// These excerpts are conversational evidence. They cannot create or verify
// a comind_pm.pm_decision_records entry or establish signing authority.
const commitment = /^(?:(?:i|we) (?:approved?|decided|agreed|chose|selected|rejected|declined|settled on)|the (?:decision|choice) (?:is|was)|(?:final )?decision\s*:)\s+(.+)/i;
const replacement = /^(?:i|we) replace (.+?) with (.+)/i;
const withdrawal = /^(?:i|we) (?:(?:withdraw|revoke|rescind) (?:the |my |our )?(?:approval|decision)(?: for| of| to)?|no longer approve) (.+)/i;
const unresolved = /^(?:(?:that )?(?:we |i )?(?:would|could|should consider|may)|tbd|undecided|unknown|pending|to be (?:decided|determined))\b/i;
const uncertain = /[?]|\b(?:if|unless|whether|hypothetically|might|maybe|subject to|pending approval)\b/i;
const inlineReason = /\bbecause\s+(?=\S)/i;
const reasonLine = /^(?:because\s+|(?:rationale|reason|why)\s*:\s*)\S/i;
const genericWords = new Set(
  "a an am as at be by do he i in is it me my of or so to we about and are branch can choice chosen conversation decide decided decision decisions did does for from give have how made most latest current on our please remind show tell that the this was were what which why with would you approve approved approval".split(" "),
);

function terms(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => !genericWords.has(word)))];
}

// Empty entries preserve boundaries so a rationale cannot cross a quoted
// message or code sample. Strip entire quoted lines before sentence splitting.
function messageLines(text: string): string[] {
  const lines: string[] = [];
  let fence = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const marker = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line) fence = "";
      lines.push("");
    } else if (marker || line.startsWith(">") || /^(?: {4}|\t)/.test(raw)) {
      fence = marker ?? "";
      lines.push("");
    } else {
      lines.push(...line.split(/(?<=[.!?])\s+/));
    }
  }
  return lines;
}

function subjectKey(text: string): string {
  return text.toLowerCase().split(/\bbecause\b/)[0].trim()
    .replace(/^(?:to |the |a |an )+/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function answerFromBranch(question: string, nodes: readonly BranchMessage[]): BranchAnswer | null {
  // This projection contains neither ledger records nor point-in-time snapshots.
  if (!question.trim() || /\b(?:signed|governed|binding authority|authoritative|ledger|as of|before|originally|first|at the time)\b/i.test(question)) return null;
  const requested = terms(question.replace(/\b(tell|give|show|remind) us\b/gi, "$1"));
  const specific = requested.filter(term => !["plan", "option", "approach", "proposal"].includes(term));
  const topics = specific.length ? specific : requested;
  const identifiers = topics.filter(term => term.length <= 2);
  const subjectTerms = topics.filter(term => term.length > 2);
  const active = new Map<string, { topics: Set<string>; answer: BranchAnswer }>();
  for (const node of nodes) {
    if (!node.messageId || node.role !== "user") continue;
    const lines = messageLines(node.text);
    for (const [index, line] of lines.entries()) {
      // Uncertainty inside a reason does not qualify the act of withdrawal.
      // A question mark can qualify the whole sentence, including its reason.
      const assertion = line.split(inlineReason, 1)[0];
      const withdrawn = withdrawal.exec(assertion);
      if (withdrawn) {
        if (!uncertain.test(assertion) && !line.includes("?")) active.delete(subjectKey(withdrawn[1]));
        continue;
      }
      if (uncertain.test(line)) continue;
      const revised = replacement.exec(line);
      const choice = revised?.[2] ?? commitment.exec(line)?.[1];
      if (!choice || unresolved.test(choice)) continue;
      const key = subjectKey(choice);
      if (!key) continue;
      if (revised) active.delete(subjectKey(revised[1]));
      const next = lines[index + 1] ?? "";
      const reason = inlineReason.test(line) ? line : reasonLine.test(next) && !uncertain.test(next) ? next : null;
      // Refresh insertion order even when an owner re-approves an older choice.
      active.delete(key);
      active.set(key, {
        topics: new Set(terms((revised ? revised[1] + " " + choice : choice).split(inlineReason)[0])),
        answer: {
          decision: { nodeId: node.nodeId, excerpt: line },
          rationale: reason ? { nodeId: node.nodeId, excerpt: reason } : null,
        },
      });
    }
  }
  for (const candidate of [...active.values()].reverse()) {
    if (identifiers.every(term => candidate.topics.has(term)) &&
        (!subjectTerms.length || subjectTerms.some(term => candidate.topics.has(term)))) {
      return candidate.answer;
    }
  }
  return null;
}
