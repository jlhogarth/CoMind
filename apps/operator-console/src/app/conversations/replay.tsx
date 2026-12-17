"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import styles from "./conversation.module.css";

import { getBrowserSupabaseClient } from "@/lib/supabase/browser";
import { isReplayId } from "@/lib/conversation-ui/replay-target";
import { dispositionSchema, reviewDigestSchema, schedulerReviewGeneration, signedReviewReadback } from "@/lib/conversation-ui/review-signature";

const hosted = process.env.NEXT_PUBLIC_CFR_TEST_REPLAY === "enabled" &&
  process.env.NEXT_PUBLIC_SUPABASE_URL === "https://sbgfuanxiqepcoboxzcl.supabase.co";

export function replayTarget(parameters: Pick<URLSearchParams, "get">) {
  const conversationId = parameters.get("replayConversationId");
  const generationId = parameters.get("replayGenerationId");
  if (!conversationId || !generationId || !isReplayId(conversationId) || !isReplayId(generationId)) return null;
  return {
    generationId: generationId.toLowerCase(),
    reviewDecision: parameters.get("reviewDecision") === "1",
    path: `/api/cfr-002d/conversations/${conversationId.toLowerCase()}/turns/${generationId.toLowerCase()}/events`,
  };
}

const decisionSchema = z.object({
  state: z.enum(["awaiting_evidence", "independent_review_required", "trigger_unresolved"]),
  selectedOptionRef: z.string(),
  uncertainty: z.string().optional(),
  evidenceRefs: z.array(z.string()).optional(),
  review: z.object({ reviewRequestDigest: reviewDigestSchema }).nullish(),
});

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

export function ProtectedReplay({ path, generationId, reviewDecision }: NonNullable<ReturnType<typeof replayTarget>>) {
  const [decision, setDecision] = useState<z.infer<typeof decisionSchema> | null>(null);
  const [signature, setSignature] = useState<z.infer<typeof signedReviewReadback> | null>(null);
  const [choice, setChoice] = useState<z.infer<typeof dispositionSchema> | null>(null);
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
      setDecision(null);
      setSignature(null);
      setChoice(null);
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
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") clear();
    }).data.subscription : null;
    return () => {
      subscription?.unsubscribe();
      inFlight.current?.abort();
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("pagehide", onHide);
    };
  }, []);

  async function read(view: "events" | "decision-review" = "events") {
    if (inFlight.current) return;
    const request = new AbortController();
    inFlight.current = request;
    const after = events.at(-1)?.localSequence ?? 0;
    setLoading(true);
    if (view === "decision-review") {
      setDecision(null);
      setSignature(null);
      setChoice(null);
    }
    try {
      const bearer = hosted ? (await getBrowserSupabaseClient().auth.getSession()).data.session?.access_token : null;
      if (request.signal.aborted) return;
      if (hosted && !bearer) {
        setEvents([]);
        setDecision(null);
        setStatus("Sign in to read this response.");
        return;
      }
      const query = view === "events" ? `after=${after}` : "view=decision-review";
      const response = await fetch(`${path}?${query}`, {
        headers: bearer ? { Authorization: "Bearer " + bearer } : undefined,
        cache: "no-store", credentials: "same-origin", redirect: "error", signal: request.signal,
      });
      if (request.signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) {
        setEvents([]);
        setDecision(null);
        setStatus(response.status === 401 ? "Sign in to read this response." : "Saved response is unavailable for this account.");
        return;
      }
      if (response.status === 409) {
        setEvents([]);
        setDecision(null);
        setStatus("Saved response could not be verified. Load again from the beginning.");
        return;
      }
      if (!response.ok) {
        setStatus("Replay is unavailable. Try again when the connection returns.");
        return;
      }
      const payload: unknown = await response.json();
      if (request.signal.aborted) return;
      if (view === "decision-review") {
        const current = decisionSchema.parse(payload);
        setDecision(current);
        setStatus("Decision review recovered.");
        if (hosted && generationId === schedulerReviewGeneration && bearer && current.review) {
          const digest = current.review.reviewRequestDigest;
          const receipt = await fetch(`${path.replace(/events$/, "review")}?reviewDigest=${digest}`, {
            headers: { Authorization: "Bearer " + bearer },
            cache: "no-store", redirect: "error", signal: request.signal,
          });
          const result = signedReviewReadback.safeParse(receipt.ok ? await receipt.json() : null);
          if (!request.signal.aborted && result.success && result.data.reviewDigest === digest) setSignature(result.data);
        }
        return;
      }
      const next = parseReplay(payload, generationId, after);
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

  async function signDecision() {
    if (inFlight.current || !choice || signature?.state !== "awaiting_signature" ||
        decision?.review?.reviewRequestDigest !== signature.reviewDigest) return;
    const request = new AbortController();
    inFlight.current = request;
    setLoading(true);
    try {
      const bearer = (await getBrowserSupabaseClient().auth.getSession()).data.session?.access_token;
      if (request.signal.aborted) return;
      if (!bearer) {
        setSignature(null);
        setStatus("Sign in again before recording your disposition.");
        return;
      }
      const response = await fetch(path.replace(/events$/, "review"), {
        method: "POST", cache: "no-store", redirect: "error", signal: request.signal,
        headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
        body: JSON.stringify({ reviewDigest: signature.reviewDigest, disposition: choice }),
      });
      const result = signedReviewReadback.safeParse(response.ok ? await response.json() : null);
      if (request.signal.aborted) return;
      if (!result.success || result.data.state !== "signed" || result.data.reviewDigest !== signature.reviewDigest ||
          result.data.disposition !== choice) {
        setSignature(null);
        setStatus("Reload the decision review to check whether your disposition was saved.");
        return;
      }
      setSignature(result.data);
      setStatus("Signed disposition recorded.");
    } catch {
      if (!request.signal.aborted) {
        setSignature(null);
        setStatus("Reload the decision review to check whether your disposition was saved.");
      }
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
    setDecision(null);
    setSignature(null);
    setChoice(null);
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
    {reviewDecision && <button type="button" disabled={loading} onClick={() => void read("decision-review")}>
      Load decision review
    </button>}
    {decision && <section aria-label="Decision review">
      <h2>{decision.state === "independent_review_required" ? "Independent review required" :
        decision.state === "awaiting_evidence" ? "Waiting for evidence" : "Review trigger unresolved"}</h2>
      <p>Original decision <strong>{decision.selectedOptionRef}</strong></p>
      {decision.uncertainty && <p>{decision.uncertainty}</p>}
      {decision.evidenceRefs?.length ? <ul aria-label="Evidence references">
        {decision.evidenceRefs.map(reference => <li key={reference}>{reference}</li>)}
      </ul> : null}
      {signature?.state === "awaiting_signature" && <fieldset disabled={loading}>
        <legend>Record your Test disposition</legend>
        <label><input type="radio" name="test-disposition" checked={choice === "retain"}
          onChange={() => setChoice("retain")} /> Keep the original decision</label>
        <label><input type="radio" name="test-disposition" checked={choice === "request_reconsideration"}
          onChange={() => setChoice("request_reconsideration")} /> Request reconsideration</label>
        <button type="button" disabled={!choice} onClick={() => void signDecision()}>Sign disposition</button>
      </fieldset>}
      {signature?.state === "signed" && <p>Signed disposition recorded. Receipt <code>{signature.receiptId}</code>.</p>}
    </section>}
    <ol aria-label="Saved events">{events.map(event => <li key={event.localSequence}>
      {event.delta ?? "Response completed."}
    </li>)}</ol>
  </main>;
}
