"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./conversation.module.css";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function replayTarget(parameters: Pick<URLSearchParams, "get">) {
  const conversationId = parameters.get("replayConversationId");
  const generationId = parameters.get("replayGenerationId");
  if (!conversationId || !generationId || !uuid.test(conversationId) || !uuid.test(generationId)) return null;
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
    return () => {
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
      const response = await fetch(`${path}?after=${after}`, {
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

  return <main className={styles.replay}>
    <a className={styles.back} href="/conversations">Conversations</a>
    <h1>Saved response</h1>
    <p role="status">{loading ? "Reading saved events…" : status}</p>
    <button type="button" disabled={loading} onClick={() => void read()}>
      {events.length ? "Replay new events" : "Load saved events"}
    </button>
    <ol aria-label="Saved events">{events.map(event => <li key={event.localSequence}>
      {event.delta ?? "Response completed."}
    </li>)}</ol>
  </main>;
}
