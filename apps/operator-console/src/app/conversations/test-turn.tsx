"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import styles from "./conversation.module.css";

type Turn = {
  conversationId: string;
  generationId: string | null;
  status: "ready" | "active" | "completed";
  lastLocalSequence: number;
  input: string;
  text: string;
};

export function testTurnTarget(parameters: Pick<URLSearchParams, "get">) {
  const id = parameters.get("testConversationId");
  return process.env.NEXT_PUBLIC_CFR_TEST_TURN === "enabled" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "https://sbgfuanxiqepcoboxzcl.supabase.co" &&
    id && isReplayId(id) ? id.toLowerCase() : null;
}

function parseTurn(value: Partial<Turn>, id: string): Turn {
  if (value?.conversationId !== id || !["ready", "active", "completed"].includes(value.status ?? "") ||
      typeof value.input !== "string" || typeof value.text !== "string" ||
      (value.status !== "ready" ? typeof value.generationId !== "string" || !isReplayId(value.generationId) : value.generationId !== null) ||
      typeof value.lastLocalSequence !== "number" || !Number.isInteger(value.lastLocalSequence) ||
      value.lastLocalSequence < 0 || value.lastLocalSequence > 4 ||
      (value.status === "completed" && value.lastLocalSequence !== 4)) throw new Error("The saved turn could not be verified.");
  return value as Turn;
}

export function TestTurn({ conversationId }: { conversationId: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("Sign in to start a synthetic Test turn.");
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(0);
  const subject = useRef<string | null>(null);
  const pending = useRef<{ id: string; input: string } | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const path = "/api/cfr-002d/conversations/" + conversationId + "/turn";

  useEffect(() => {
    const clear = () => {
      inFlight.current?.abort();
      inFlight.current = null;
      setBusy(false);
      setTurn(null);
      setDraft("");
      pending.current = null;
    };
    const { data: { subscription } } = getBrowserSupabaseClient().auth.onAuthStateChange((_event, session) => {
      const nextSubject = session?.user.id ?? null;
      if (subject.current !== nextSubject) clear();
      subject.current = nextSubject;
      setToken(session?.access_token ?? null);
      if (!session) setNotice("Sign in to start a synthetic Test turn.");
    });
    const restore = (event: PageTransitionEvent) => { if (event.persisted) setRestored(value => value + 1); };
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore);
      inFlight.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetch(path, { cache: "no-store", redirect: "error", headers: { Authorization: "Bearer " + token }, signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(data.error);
        setTurn(parseTurn(data, conversationId));
        setNotice("Test conversation loaded.");
      }).catch(error => {
        if (!controller.signal.aborted) {
          setTurn(null);
          setNotice(error instanceof Error ? error.message : "Test conversation is unavailable.");
        }
      });
    return () => controller.abort();
  }, [path, token, conversationId, restored]);

  async function signIn() {
    try {
      const destination = new URL(window.location.pathname + window.location.search, window.location.origin).href;
      const { error } = await getBrowserSupabaseClient().auth.signInWithOAuth({
        provider: "google", options: { redirectTo: destination },
      });
      if (error) throw error;
    } catch {
      setNotice("Google sign-in is unavailable for this preview.");
    }
  }

  async function run(start: boolean) {
    if (!turn || !token || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    try {
      async function post(action: Record<string, unknown>) {
        const response = await fetch(path, {
          method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify(action),
        });
        const data = await response.json();
        if (!response.ok) {
          if ([401, 403, 404].includes(response.status)) setTurn(null);
          throw new Error(data.error);
        }
        const saved = parseTurn(data, conversationId);
        if (!controller.signal.aborted) setTurn(saved);
        return saved;
      }

      let saved = turn;
      if (start) {
        pending.current ??= { id: crypto.randomUUID(), input: draft.trim() };
        saved = await post({ kind: "start", ...pending.current });
        pending.current = null;
        setDraft("");
      }
      const stopAfter = start ? 2 : 4;
      for (let attempt = 0; attempt < 4 && saved.status === "active" && saved.lastLocalSequence < stopAfter; attempt += 1) {
        saved = await post({ kind: "advance", id: saved.generationId, after: saved.lastLocalSequence });
      }
      if (!controller.signal.aborted) setNotice(saved.status === "completed" ?
        "Response complete. The recovered reply is saved." : "Response paused. Reload or tap Resume response.");
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : "Reconnect to recover the saved turn.");
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setBusy(false);
      }
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    void run(true);
  }

  return <main className={styles.replay}>
    <h1>Synthetic Test chat</h1>
    {!token && <button type="button" onClick={() => void signIn()}>Continue with Google</button>}
    {token && <button type="button" onClick={() => void getBrowserSupabaseClient().auth.signOut()}>Sign out</button>}
    <p role="status">{busy ? "Saving response events…" : notice}</p>
    {turn?.generationId && <section aria-label="Saved turn">
      <p>Generation {turn.generationId}</p>
      <p>{turn.lastLocalSequence} response events saved.</p>
      <p><strong>You</strong> {turn.input}</p>
      {turn.text && <p><strong>CoMind</strong> {turn.text}</p>}
    </section>}
    {turn?.status === "active" &&
      <button type="button" onClick={() => void run(false)} disabled={busy}>Resume response</button>}
    {turn && turn.status !== "active" && <form className={styles.testTurnComposer} onSubmit={send}>
      <label htmlFor="test-message">Synthetic message</label>
      <textarea id="test-message" rows={3} maxLength={2000} value={draft} disabled={busy}
        readOnly={!!pending.current} onChange={event => setDraft(event.target.value)} />
      <button type="submit" disabled={busy || !draft.trim()}>Send and pause</button>
    </form>}
  </main>;
}
