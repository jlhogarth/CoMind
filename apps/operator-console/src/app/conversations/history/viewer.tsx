"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import { BranchChat } from "./branch-chat";
import { downloadConversation, readConversation, transcript, type Turn } from "@/lib/chist/saved-conversation";
import { answerBranchQuestion, evidenceFromBranch, suggestedAcronyms } from "@/lib/chist/branch-answer";
import styles from "../conversation.module.css";

type Match = { conversationId: string; title: string | null; updatedAt: string | null; messageCount: number };
type Results = { matches: Match[]; more: boolean; conversationCount: number };
type Detail = Match & {
  importId: string;
  archiveHash: string;
  sourceHash: string;
  certifiedAt: string;
  attachmentCount: number;
  topologyHash: string;
  sourceHash: string;
  archiveHash: string;
  branches: { id: string; active: boolean }[];
  selectedBranch: string | null;
  nodes: { nodeId: string; parentId: string | null; role: string | null; messageId: string | null; createdAt?: string | null; text: string }[];
};

type Saved = Awaited<ReturnType<typeof readConversation>>;

const messageTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Indiana/Indianapolis", month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

function archiveMessageAnchor(nodeId: string) {
  return "archived-message-" + nodeId;
}

function BranchContinuation({ detail, onAsk, initial }: { detail: Detail; onAsk: () => void; initial: Turn[] }) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState(initial);
  const [saveStatus, setSaveStatus] = useState("");

  function save() {
    try {
      downloadConversation(detail, turns);
      setSaveStatus("Download requested. Keep the text file in Files to reopen it later.");
    } catch {
      setSaveStatus("Could not download this conversation. Your questions are still here.");
    }
  }

  const latest = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!turns.length) {
      input.current?.focus();
      return;
    }
    latest.current?.focus({ preventScroll: true });
    latest.current?.scrollIntoView({ block: "start" });
  }, [turns]);

  const acronyms = useMemo(() => suggestedAcronyms(detail.nodes), [detail.nodes]);

  function ask(event: FormEvent) {
    event.preventDefault();
    submitQuestion(question.trim());
    setQuestion("");
  }

  function submitQuestion(text: string) {
    if (!text) return;
    const answer = answerBranchQuestion(text, detail.nodes);
    setSaveStatus("");
    onAsk();
    setTurns(current => [...current, { question: text, answer }]);
  }

  return <section aria-label="Branch continuation">
    <h3 id="branch-questions">Questions on this branch</h3>
    <p>Save before switching branches or leaving. The file includes your questions, answers and cited excerpts.</p>
    <div role="log" aria-label="Branch answers">
      {turns.map(({ question: asked, answer: { answer, withdrawn, conditions, definition } }, index) => <article key={index}
        ref={index === turns.length - 1 ? latest : null} tabIndex={-1} className={styles.branchTurn}>
        <small>Your question</small>
        <h4>{asked}</h4>
        <strong>Branch answer</strong>
        {definition ? <>
          {!definition.sources.length && <p>No explicit expansion of {definition.term} was found on this branch.</p>}
          {definition.sources.length > 1 && <p>This branch gives different meanings for {definition.term}.</p>}
          {definition.sources.map(source => <div key={source.nodeId + source.excerpt}>
            <blockquote>{source.excerpt}</blockquote>
            <p>Archived {source.role === "user" ? "owner" : "assistant"} definition</p>
            <a href={"#" + encodeURIComponent(archiveMessageAnchor(source.nodeId))}>Open definition source</a>
          </div>)}
        </> : answer ? <>
          <p><strong>Archived owner statement</strong></p>
          <blockquote>{answer.decision.excerpt}</blockquote>
          <a href={"#" + encodeURIComponent(archiveMessageAnchor(answer.decision.nodeId))}>Open decision source</a>
          {answer.rationale ? <>
            <p><strong>Rationale</strong></p>
            {answer.rationale.excerpt === answer.decision.excerpt
              ? <p>The decision source also states the rationale.</p>
              : <blockquote>{answer.rationale.excerpt}</blockquote>}
            <a href={"#" + encodeURIComponent(archiveMessageAnchor(answer.rationale.nodeId))}>Open rationale source</a>
          </> : <p>This branch did not state a rationale alongside the decision.</p>}
        </> : withdrawn ? <>
          <p><strong>Withdrawn by the owner on this branch</strong></p>
          <blockquote>{withdrawn.excerpt}</blockquote>
          <a href={"#" + encodeURIComponent(archiveMessageAnchor(withdrawn.nodeId))}>Open withdrawal source</a>
        </> : <p>No explicit owner decision matching this question was found in the selected branch.</p>}
        {conditions.map((condition, i) => <div key={i}>
          <p><strong>Conditional withdrawal</strong> · Outcome unverified</p>
          <blockquote>{condition.excerpt}</blockquote>
          <a href={"#" + encodeURIComponent(archiveMessageAnchor(condition.nodeId))}>Open condition source</a>
        </div>)}
      </article>)}
    </div>
    {turns.length > 0 && <>
      <button type="button" onClick={save}>Save conversation</button>
      <p role="status">{saveStatus}</p>
    </>}
    <form className={styles.testTurnComposer} onSubmit={ask}>
      <label htmlFor="history-branch-question">Ask about a decision or acronym</label>
      {acronyms.length > 0 && <div aria-label="Definitions in this branch" role="group">
        {acronyms.map(term => <button type="button" key={term}
          onClick={() => submitQuestion("What does " + term + " stand for?")}>Define {term}</button>)}
      </div>}
      <input ref={input} id="history-branch-question" value={question} maxLength={300}
        onChange={event => setQuestion(event.target.value)} />
      <button type="submit" disabled={!question.trim()}>Ask branch</button>
    </form>
  </section>;
}

export function CertifiedHistory() {
  const [token, setToken] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Results | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [showResults, setShowResults] = useState(true);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (detail) {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: "center" });
    }
  }, [detail]);
  const [restored, setRestored] = useState<Turn[]>([]);
  const [sessionKey, setSessionKey] = useState(0);
  const [continuing, setContinuing] = useState(false);
  const [status, setStatus] = useState("Sign in to view the certified native export.");
  const [busy, setBusy] = useState(false);
  const subject = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const reset = () => {
      active.current?.abort();
      active.current = null;
      setBusy(false);
      setMatches(null);
      setDetail(null);
      setQuery("");
      setRestored([]);
      setContinuing(false);
    };
    const { data: { subscription } } = getBrowserSupabaseClient().auth.onAuthStateChange((_event, session) => {
      const user = session?.user.id ?? null;
      if (user !== subject.current) reset();
      subject.current = user;
      setToken(session?.access_token ?? null);
      setStatus(session ? "Search by conversation title, or leave it blank to see the latest conversations." :
        "Sign in to view the certified native export.");
    });
    window.addEventListener("pagehide", reset);
    return () => {
      window.removeEventListener("pagehide", reset);
      active.current?.abort();
      subscription.unsubscribe();
    };
  }, []);

  async function signIn() {
    try {
      const redirectTo = new URL("/conversations/history", window.location.origin).href;
      const { error } = await getBrowserSupabaseClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
      if (error) throw error;
    } catch {
      setStatus("Google sign-in is unavailable for this Test preview.");
    }
  }

  async function signOut() {
    const { error } = await getBrowserSupabaseClient().auth.signOut();
    if (error) setStatus("Sign-out failed. Try again before switching accounts.");
  }

  async function load(request: { search: string } | { conversation: string; branch?: string } | File) {
    if (!token || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      let saved: Saved | undefined;
      if (request instanceof File) {
        try {
          saved = await readConversation(request);
        } catch {
          throw new Error("Choose an unmodified CoMind conversation file up to 8 MB.");
        }
      }
      if (controller.signal.aborted) return;
      const intent = saved ? { conversation: saved.conversation, branch: saved.branch } : request;
      const reply = await fetch("/api/chist/history", {
        method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      });
      const data = await reply.json();
      if (controller.signal.aborted) return;
      if (!reply.ok) {
        if ([401, 404].includes(reply.status)) {
          setMatches(null);
          setDetail(null);
        }
        throw new Error(data.error);
      }
      // The file supplies questions only. Rebuild answers from the authorized branch.
      const replay = saved?.questions.map(question => ({
        question, answer: answerBranchQuestion(question, data.nodes),
      })) ?? [];
      if (saved && transcript(data, replay) !== saved.text) {
        // Older files used decision-only retrieval even for acronym questions.
        const legacy = saved.questions.map(question => ({ question, answer: evidenceFromBranch(question, data.nodes) }));
        const previous = saved.questions.map(question => ({ question, answer: answerBranchQuestion(question, data.nodes, true) }));
        if (transcript(data, legacy) !== saved.text && transcript(data, previous) !== saved.text) {
          throw new Error("The file differs from the current certified branch or its answers. Open the text file in Files to read the saved copy.");
        }
      }
      setSessionKey(key => key + 1);
      setRestored(replay);
      setContinuing(!!saved);
      setShowResults("search" in intent);
      if ("search" in intent) {
        const results = data as Results;
        setMatches(results);
        setDetail(null);
        setStatus(results.matches.length
          ? results.more ? "First 20 matches shown. Refine the title to narrow the results." : "Search results are ready."
          : "No matching conversation titles.");
      } else {
        setDetail(data as Detail);
        setStatus(saved ? "Saved conversation reopened." : "Certified source conversation loaded.");
      }
    } catch (error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : "Certified history is unavailable.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  function search(event: FormEvent) {
    event.preventDefault();
    void load({ search: query });
  }

  return <main className={styles.replay}>
    <h1>Certified conversation history</h1>
    <p>Read-only native ChatGPT export</p>
    {token
      ? <button type="button" onClick={() => void signOut()}>Sign out</button>
      : <button type="button" onClick={() => void signIn()}>Continue with Google</button>}
    <p role="status">{busy ? "Reading certified history…" : status}</p>
    {token && <form className={styles.testTurnComposer} onSubmit={search}>
      <label htmlFor="history-title">Conversation title</label>
      <input id="history-title" type="search" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
      <button type="submit" disabled={busy}>Search history</button>
    </form>}
    {token && <div className={styles.testTurnComposer}>
      <label htmlFor="saved-conversation">Open saved conversation</label>
      <input id="saved-conversation" type="file" accept=".txt,text/plain" disabled={busy}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }} />
    </div>}
    {matches && <section aria-label="Search results">
      {detail && <button type="button" aria-expanded={showResults} aria-controls="history-matches"
        onClick={() => setShowResults(open => !open)}>
        {showResults ? "Hide results" : "Show results"} ({matches.matches.length})
      </button>}
      <div id="history-matches" hidden={!!detail && !showResults}>
        <p>{matches.conversationCount.toLocaleString()} conversations in the certified export</p>
        <ul className={styles.historyResults}>{matches.matches.map(match => <li key={match.conversationId}>
          <button type="button" disabled={busy} onClick={() => void load({ conversation: match.conversationId })}>
            {match.title || "Untitled conversation"}
          </button>
          <span>{match.messageCount} messages</span>
        </li>)}</ul>
      </div>
    </section>}
    {detail && <section aria-label="Archived conversation" className={styles.historyDetail}>
      <h2 ref={title} tabIndex={-1} className={styles.historyTitle}>{detail.title || "Untitled conversation"}</h2>
      <p>Certified {new Date(detail.certifiedAt).toLocaleDateString()} · {detail.attachmentCount} attachment references</p>
      {detail.branches.length > 0 && <label>Archived branch{" "}
        <select value={detail.selectedBranch ?? ""} disabled={busy}
          onChange={event => void load({ conversation: detail.conversationId, branch: event.target.value })}>
          {detail.branches.map((branch, index) => <option key={branch.id} value={branch.id}>
            {branch.active ? "Active at export" : "Alternate branch " + (index + 1)}
          </option>)}
        </select>
      </label>}
      {process.env.NEXT_PUBLIC_CHIST_CHAT_TEST === "enabled" && !busy && token && detail.selectedBranch &&
        <BranchChat key={JSON.stringify([subject.current,detail.importId,detail.conversationId,detail.selectedBranch,detail.topologyHash,detail.certifiedAt,detail.archiveHash,detail.sourceHash])}
          token={token} source={{importId:detail.importId,conversationId:detail.conversationId,
            selectedBranch:detail.selectedBranch,topologyHash:detail.topologyHash,sourceHash:detail.sourceHash,
            archiveHash:detail.archiveHash,certifiedAt:detail.certifiedAt}}/>}
      {detail.selectedBranch && (!continuing || busy) &&
        <button type="button" disabled={busy} onClick={() => { setShowResults(false); setContinuing(true); }}>Continue from this branch</button>}
      {continuing && <div hidden={busy}>
        <BranchContinuation key={sessionKey} initial={restored} detail={detail} onAsk={() => setShowResults(false)} />
      </div>}
      <div className={styles.archiveLabel}>
        <strong>Historical conversation</strong>
        {continuing && <a href="#branch-questions">Back to questions</a>}
      </div>
      <ol className={styles.historyMessages}>{detail.nodes.filter(node => node.messageId).map(node =>
        <li key={node.nodeId} id={archiveMessageAnchor(node.nodeId)} tabIndex={-1}>
        <strong>{node.role ?? "Unknown role"}</strong>
        {node.createdAt && Number.isFinite(Date.parse(node.createdAt))
          ? <time dateTime={node.createdAt}>{messageTime.format(new Date(node.createdAt))}</time>
          : <small>Original time unavailable</small>}
        {node.text && <p>{node.text}</p>}
      </li>)}</ol>
      <details><summary>Source provenance</summary>
        <p>Certified import {detail.importId}</p>
        <p>Source conversation {detail.conversationId}</p>
        <p>Branch tip {detail.selectedBranch ?? "Unavailable"}</p>
        <p>Topology hash {detail.topologyHash}</p>
      </details>
    </section>}
  </main>;
}
