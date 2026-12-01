"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./conversation.module.css";

import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import { isReplayId } from "@/lib/conversation-ui/replay-target";

const hosted = process.env.NEXT_PUBLIC_CFR_TEST_REPLAY === "enabled" &&
  process.env.NEXT_PUBLIC_SUPABASE_URL === "https://sbgfuanxiqepcoboxzcl.supabase.co";

export function replayTarget(parameters: Pick<URLSearchParams, "get">) {
  const conversationId = parameters.get("replayConversationId");
  const generationId = parameters.get("replayGenerationId");
  if (!conversationId || !generationId || !isReplayId(conversationId) || !isReplayId(generationId)) return null;
  return {
    generationId: generationId.toLowerCase(),
    path: `/api/cfr-002d/conversations/${conversationId.toLowerCase()}/turns/${generationId.toLowerCase()}/events`,
  };
}

type SavedEvent = { localSequence: number; providerEventType: string; delta: string | null };

function parseReplay(value: unknown, generationId: string, after: number): SavedEvent[] {
  if (!value || typeof value !== "object") throw new Error("Invalid replay");
  const reply = value as Record<string, unknown>;
  if (reply.generationId !== generationId || !Array.isArray(reply.receipts) ||
      reply.lastLocalSequence !== after + reply.receipts.length) throw new Error("Invalid replay cursor");
  return reply.receipts.map((item, index) => {
    if (item?.generationId !== generationId || item.localSequence !== after + index + 1 ||
        !(item.providerEventType === "response.output_text.delta" && typeof item.delta === "string" ||
          item.providerEventType === "response.completed" && item.delta === null)) {
      throw new Error("Invalid replay receipt");
    }
    return { localSequence: item.localSequence, providerEventType: item.providerEventType, delta: item.delta };
  });
}

export function ProtectedReplay({ path, generationId }: NonNullable<ReturnType<typeof replayTarget>>) {
  const [events, setEvents] = useState<SavedEvent[]>([]);
  const [status, setStatus] = useState("Load the saved response to begin.");
  const [loading, setLoading] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    const clear = () => {
      inFlight.current?.abort();
      inFlight.current = null;
      setEvents([]);
      setLoading(false);
      setStatus("Load the saved response to verify your access.");
    };
    let restored = false;
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted || restored) clear();
    };
    const onHide = () => { restored = true; clear(); };
    window.addEventListener("pageshow", onShow);
    window.addEventListener("pagehide", onHide);
    const subscription = hosted ? getBrowserSupabaseClient().auth.onAuthStateChange((event, session) => {
      setSignedIn(Boolean(session));
      if (event === "SIGNED_OUT") clear();
    }).data.subscription : null;
    return () => {
      subscription?.unsubscribe();
      inFlight.current?.abort();
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("pagehide", onHide);
    };
  }, []);

  async function read() {
    if (inFlight.current) return;
    const request = new AbortController();
    inFlight.current = request;
    const after = events.at(-1)?.localSequence ?? 0;
    setLoading(true);
    try {
      const bearer = hosted ? (await getBrowserSupabaseClient().auth.getSession()).data.session?.access_token : null;
      if (request.signal.aborted) return;
      if (hosted && !bearer) {
        setEvents([]);
        setStatus("Sign in to read this response.");
        return;
      }
      const response = await fetch(`${path}?after=${after}`, {
        headers: bearer ? { Authorization: "Bearer " + bearer } : undefined,
        cache: "no-store", credentials: "same-origin", redirect: "error", signal: request.signal,
      });
      if (request.signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) {
        setEvents([]);
        setStatus(response.status === 401 ? "Sign in to read this response." : "Saved response is unavailable for this account.");
        return;
      }
      if (response.status === 409) {
        setEvents([]);
        setStatus("Saved response could not be verified. Load again from the beginning.");
        return;
      }
      if (!response.ok) {
        setStatus("Replay is unavailable. Try again when the connection returns.");
        return;
      }
      const next = parseReplay(await response.json(), generationId, after);
      if (request.signal.aborted) return;
      setEvents([...events, ...next]);
      setStatus(next.length ? "Saved response recovered." : "No new saved events.");
    } catch {
      if (!request.signal.aborted) setStatus("Replay could not be read. Try again.");
    } finally {
      if (inFlight.current === request) {
        inFlight.current = null;
        setLoading(false);
      }
    }
  }

  async function signIn() {
    try {
      const redirectTo = new URL(window.location.pathname + window.location.search, window.location.origin).href;
      const { error } = await getBrowserSupabaseClient().auth.signInWithOAuth({
        provider: "google", options: { redirectTo },
      });
      if (error) throw error;
    } catch {
      setStatus("Google sign-in is unavailable for this Test preview.");
    }
  }

  async function signOut() {
    setEvents([]);
    inFlight.current?.abort();
    inFlight.current = null;
    setLoading(false);
    const { error } = await getBrowserSupabaseClient().auth.signOut();
    setStatus(error ? "Sign-out could not be confirmed." : "Signed out.");
  }

  return <main className={styles.replay}>
    <a className={styles.back} href="/conversations">Conversations</a>
    <h1>Saved response</h1>
    {hosted && (signedIn ?
      <button type="button" onClick={() => void signOut()}>Sign out</button> :
      <button type="button" onClick={() => void signIn()}>Continue with Google</button>)}
    <p role="status">{loading ? "Reading saved events…" : status}</p>
    <button type="button" disabled={loading} onClick={() => void read()}>
      {events.length ? "Replay new events" : "Load saved events"}
    </button>
    <ol aria-label="Saved events">{events.map(event => <li key={event.localSequence}>
      {event.delta ?? "Response completed."}
    </li>)}</ol>
  </main>;
}
