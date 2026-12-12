"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import { answerFromBranch, type BranchAnswer } from "@/lib/chist/branch-answer";
import { BranchChat } from "./branch-chat";
import styles from "../conversation.module.css";

type Match = { conversationId: string; title: string | null; updatedAt: string | null; messageCount: number };
type Results = { matches: Match[]; more: boolean; conversationCount: number };
type Detail = Match & {
  importId: string;
  certifiedAt: string;
  attachmentCount: number;
  topologyHash: string;
  sourceHash: string;
  archiveHash: string;
  branches: { id: string; active: boolean }[];
  selectedBranch: string | null;
  nodes: { nodeId: string; parentId: string | null; role: string | null; messageId: string | null; text: string }[];
};

type Turn = { question: string; answer: BranchAnswer | null };

function archiveMessageAnchor(nodeId: string) {
  return "archived-message-" + nodeId;
}

function BranchContinuation({ detail }: { detail: Detail }) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);

  function ask(event: FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!text) return;
    const answer = answerFromBranch(text, detail.nodes);
    setTurns(current => [...current, { question: text, answer }]);
    setQuestion("");
  }

  return <section aria-label="Branch continuation">
    <h3>Ask this branch</h3>
    <p>Answers cite explicit choices in owner messages on this branch. Governed approvals are recorded separately. Try “What did we decide and why?”</p>
    <div role="log" aria-label="Branch answers">
      {turns.map(({ question: asked, answer }, index) => <article key={index}>
        <h4>{asked}</h4>
        {answer ? <>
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
        </> : <p>No explicit owner decision matching this question was found in the selected branch.</p>}
      </article>)}
    </div>
    <form className={styles.testTurnComposer} onSubmit={ask}>
      <label htmlFor="history-branch-question">Ask about a decision</label>
      <input id="history-branch-question" value={question} maxLength={300}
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

  async function load(intent: { search: string } | { conversation: string; branch?: string }) {
    if (!token || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setContinuing(false);
    try {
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
      if ("search" in intent) {
        const results = data as Results;
        setMatches(results);
        setDetail(null);
        setStatus(results.matches.length
          ? results.more ? "First 20 matches shown. Refine the title to narrow the results." : "Search results are ready."
          : "No matching conversation titles.");
      } else {
        setDetail(data as Detail);
        setStatus("Certified source conversation loaded.");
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
    {matches && <section aria-label="Search results">
      <p>{matches.conversationCount.toLocaleString()} conversations in the certified export</p>
      <ul className={styles.historyResults}>{matches.matches.map(match => <li key={match.conversationId}>
        <button type="button" disabled={busy} onClick={() => void load({ conversation: match.conversationId })}>
          {match.title || "Untitled conversation"}
        </button>
        <span>{match.messageCount} messages</span>
      </li>)}</ul>
    </section>}
    {detail && <section aria-label="Archived conversation" className={styles.historyDetail}>
      <h2>{detail.title || "Untitled conversation"}</h2>
      <p>Certified {new Date(detail.certifiedAt).toLocaleDateString()} · {detail.attachmentCount} attachment references</p>
      {detail.branches.length > 0 && <label>Archived branch{" "}
        <select value={detail.selectedBranch ?? ""} disabled={busy}
          onChange={event => void load({ conversation: detail.conversationId, branch: event.target.value })}>
          {detail.branches.map((branch, index) => <option key={branch.id} value={branch.id}>
            {branch.active ? "Active at export" : "Alternate branch " + (index + 1)}
          </option>)}
        </select>
      </label>}
      {detail.selectedBranch && !continuing &&
        <button type="button" disabled={busy} onClick={() => setContinuing(true)}>Continue from this branch</button>}
      {continuing && <BranchContinuation detail={detail} />}
      {process.env.NEXT_PUBLIC_CHIST_CHAT_TEST === "enabled" && !busy && token && detail.selectedBranch &&
        <BranchChat key={JSON.stringify([subject.current,detail.importId,detail.conversationId,detail.selectedBranch,detail.topologyHash,detail.certifiedAt,detail.archiveHash,detail.sourceHash])}
          token={token} source={{importId:detail.importId,conversationId:detail.conversationId,
            selectedBranch:detail.selectedBranch,topologyHash:detail.topologyHash,sourceHash:detail.sourceHash,
            archiveHash:detail.archiveHash,certifiedAt:detail.certifiedAt}}/>}
      <ol className={styles.historyMessages}>{detail.nodes.filter(node => node.messageId).map(node =>
        <li key={node.nodeId} id={archiveMessageAnchor(node.nodeId)} tabIndex={-1}>
        <strong>{node.role ?? "Unknown role"}</strong>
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
