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
const commitment = /^(?:(?:i|we) (?:approved?|decided|agreed|chose|selected|reject(?:ed)?|decline(?:d)?|settled on)|the (?:decision|choice) (?:is|was)|(?:final )?decision\s*:)\s+(.+)/i;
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
  // Keep the reference together so an issue number cannot satisfy a PR query.
  const normalized = text.toLowerCase().replace(/\bpull request\s*#?\s*(\d+)\b/g, "pr $1");
  const references = [...normalized.matchAll(/\b(pr|issue)\s*#?\s*(\d+)\b/g)]
    .map(match => match[1] + "#" + match[2]);
  return [...references, ...new Set((normalized.match(/[\p{L}\p{N}]+/gu) ?? [])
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

export type BranchEvidence = {
  definition?: { term: string; sources: (Citation & { role: string })[] };
  answer: BranchAnswer | null;
  withdrawn: Citation | null;
  conditions: Citation[];
};

export function evidenceFromBranch(question: string, nodes: readonly BranchMessage[]): BranchEvidence {
  const empty: BranchEvidence = { answer: null, withdrawn: null, conditions: [] };
  // This projection contains neither ledger records nor point-in-time snapshots.
  if (!question.trim() || /\b(?:signed|governed|binding authority|authoritative|ledger|as of|before|originally|first|at the time)\b/i.test(question)) return empty;
  const requested = terms(question.replace(/\b(tell|give|show|remind) us\b/gi, "$1"));
  const specific = requested.filter(term => !["plan", "option", "approach", "proposal"].includes(term));
  const topics = specific.length ? specific : requested;
  const isIdentifier = (term: string) => term.length <= 2 || /\d/.test(term);
  const identifiers = topics.filter(isIdentifier);
  const subjectTerms = topics.filter(term => !isIdentifier(term));
  const active = new Map<string, { topics: Set<string>; answer: BranchAnswer }>();
  const withdrawals = new Map<string, Citation>();
  const conditions = new Map<string, Citation[]>();
  for (const node of nodes) {
    if (!node.messageId || node.role !== "user") continue;
    const lines = messageLines(node.text);
    for (const [index, line] of lines.entries()) {
      // Uncertainty inside a reason does not qualify the act of withdrawal.
      // A question mark can qualify the whole sentence, including its reason.
      const assertion = line.split(inlineReason, 1)[0];
      const prefix = /^(?:if|unless) [^,]+,\s*(.+)$/i.exec(line);
      const suffix = /^(.+?)\s+(?:if|unless)\s+.+$/i.exec(assertion);
      const conditionalAct = prefix?.[1] ?? suffix?.[1];
      if (conditionalAct && !line.includes("?")) {
        const subject = withdrawal.exec(conditionalAct)?.[1];
        if (subject) {
          const key = subjectKey(subject);
          if (active.has(key)) conditions.set(key, [...(conditions.get(key) ?? []), { nodeId: node.nodeId, excerpt: line }]);
          continue;
        }
      }
      const withdrawn = withdrawal.exec(assertion);
      if (withdrawn) {
        if (!uncertain.test(assertion) && !line.includes("?")) {
          const key = subjectKey(withdrawn[1]);
          active.delete(key);
          conditions.delete(key);
          withdrawals.delete(key);
          withdrawals.set(key, { nodeId: node.nodeId, excerpt: line });
        }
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
      conditions.delete(key);
      withdrawals.delete(key);
      active.set(key, {
        topics: new Set(terms((revised ? revised[1] + " " + choice : choice).split(inlineReason)[0])),
        answer: {
          decision: { nodeId: node.nodeId, excerpt: line },
          rationale: reason ? { nodeId: node.nodeId, excerpt: reason } : null,
        },
      });
    }
  }
  for (const [key, candidate] of [...active.entries()].reverse()) {
    if (identifiers.every(term => candidate.topics.has(term)) &&
        (!subjectTerms.length || subjectTerms.some(term => candidate.topics.has(term)))) {
      return { answer: candidate.answer, withdrawn: null, conditions: conditions.get(key) ?? [] };
    }
  }
  for (const [key, citation] of [...withdrawals.entries()].reverse()) {
    const words = terms(key);
    if (topics.length && topics.every(term => words.includes(term))) return { ...empty, withdrawn: citation };
  }
  return empty;
}

export function answerFromBranch(question: string, nodes: readonly BranchMessage[]): BranchAnswer | null {
  return evidenceFromBranch(question, nodes).answer;
}

// Definition evidence can come from either speaker. Keep it out of decision resolution.
export function answerBranchQuestion(question: string, nodes: readonly BranchMessage[], originalSyntax = false): BranchEvidence {
  const match = /\bwhat\s+does\s+([a-z][a-z0-9]{1,19})\s+(?:stand\s+for|mean)(?:\s+(?:here|in (?:this (?:branch|conversation)|comind)))?\s*[?.!]*$/i.exec(question.trim());
  const normalized = question.replace(/[\u200b-\u200d\ufeff]/g, "").trim();
  const explicit = /\bwhat\s+does\s+(?:the\s+(?:acronym|term)\s+)?([a-z][a-z0-9]{1,19})\s+(?:stands?\s+for|mean)\b/i.exec(normalized);
  const short = /^(?:(?:what(?:\s+is|['’]s)|define|explain|meaning of)\s+)?([a-z][a-z0-9]{1,19})(?:\s+(?:here|in comind|meanings?))?\s*[?.!]*$/i.exec(normalized);
  const candidate = originalSyntax ? match : explicit ?? short;
  if (!candidate) return evidenceFromBranch(question, nodes);

  const term = candidate[1].toUpperCase();
  const direct = new RegExp("^" + term + "\\s+(?:means|stands for|is short for)\\s+(.+)$", "i");
  const parenthetical = new RegExp("^(.{2,160}?)\\s+\\(" + term + "\\)", "i");
  const sources = new Map<string, Citation & { role: string }>();
  for (const node of nodes) {
    if (!node.messageId || (node.role !== "user" && node.role !== "assistant")) continue;
    for (const line of messageLines(node.text)) {
      const clean = line.replace(/[*_]/g, "").split(/(?<=[.!?])\s+/, 1)[0].replace(/^[-•]\s+/, "");
      const definition = direct.exec(clean) ?? parenthetical.exec(clean);
      if (!definition || uncertain.test(clean)) continue;
      const expansion = definition[1].replace(/[.!]+$/, "").trim();
      const words = expansion.match(/[\p{L}\p{N}]+/gu) ?? [];
      if (words.map(word => word[0]).join("").toUpperCase() !== term) continue;
      sources.set(expansion.toLowerCase(), { role: node.role, nodeId: node.nodeId, excerpt: expansion });
    }
  }
  // Preserve short decision queries such as "EU?" when there is no definition.
  if (!originalSyntax && !explicit && !sources.size) return evidenceFromBranch(question, nodes);
  return { answer: null, withdrawn: null, conditions: [], definition: { term, sources: [...sources.values()] } };
}

export function suggestedAcronyms(nodes: readonly BranchMessage[]): string[] {
  const candidates = new Set<string>();
  for (const node of nodes) {
    if (!node.messageId || (node.role !== "user" && node.role !== "assistant")) continue;
    for (const match of node.text.matchAll(/\b([A-Z][A-Z0-9]{1,19})\b[*_]*\s+(?:means|stands for|is short for)\b|\(([A-Z][A-Z0-9]{1,19})\)/g)) {
      candidates.add(match[1] ?? match[2]);
      if (candidates.size >= 12) break;
    }
    if (candidates.size >= 12) break;
  }
  return [...candidates].filter(term =>
    answerBranchQuestion("What does " + term + " stand for?", nodes).definition?.sources.length
  ).slice(0, 4);
}
