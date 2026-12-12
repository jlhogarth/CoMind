"use client";

import { useEffect, useState } from "react";
import { getBrowserSupabaseClient } from "@/lib/supabase/browser";

const discussion = "72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8";
type Review = {
  version: number;
  duty: string;
  state: string;
  plan: Record<string, string> | null;
  artifact: string | null;
  active_operation: string | null;
  events: Array<{
    operation: string;
    principal: string;
    action: string;
    recorded_at: string;
    payload: Record<string, unknown>;
  }>;
};

export default function FoundryReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [message, setMessage] = useState("Checking access…");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(command?: string, body: Record<string, unknown> = {}) {
    if (busy || (command && !review)) return;
    setBusy(true);
    try {
      if (process.env.NEXT_PUBLIC_SUPABASE_URL !== "https://sbgfuanxiqepcoboxzcl.supabase.co") {
        throw new Error();
      }
      const client = getBrowserSupabaseClient();
      const { data, error } = await client.rpc("foundry648_review", {
        target: discussion,
        ...(command ? { expected: review?.version, request_id: crypto.randomUUID(), command, body } : {}),
      });
      if (error || !data) throw new Error();
      setReview(data as Review);
      if (command === "comment") setComment("");
      setMessage("Last checked " + new Date().toLocaleTimeString());
    } catch {
      setReview(null);
      setMessage(command
        ? "Action unconfirmed. Refresh and check the history before retrying."
        : "Review unavailable. Check your Test session and review access.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void submit(); }, []);

  function control(command: string, label: string, body: Record<string, unknown> = {}) {
    return <button type="button" disabled={busy} onClick={() => {
      if (window.confirm(label + " for revision " + review?.version + "?")) void submit(command, body);
    }}>{label}</button>;
  }

  return <main style={{ maxWidth: 720, margin: "auto", padding: "24px 18px", overflowWrap: "anywhere" }}>
    <a href="/agent-work">Agent work</a>
    <h1>Memory research review</h1>
    <p role="status">{message}</p>
    <button disabled={busy} onClick={() => void submit()}>Refresh</button>
    {review && <>
      <h2>Test · {review.state.replaceAll("_", " ")}</h2>
      <p>Revision {review.version} · Your role is {review.duty}</p>
      {review.active_operation && <p>Awaiting runner evidence for {review.active_operation}</p>}
      {review.duty === "owner" && <div style={{display:"flex", flexWrap:"wrap", gap:12}}>
        {!["paused","pausing","denied","revoked","revoking","stopping","stopped"].includes(review.state)
          && control("pause","Pause")}
        {!["denied","revoked","revoking","stopping","stopped"].includes(review.state)
          && control("revoke","Revoke authority")}
        {!["stopping","stopped","revoking","revoked","denied"].includes(review.state)
          && control("stop","Stop")}
      </div>}
      {review.plan ? <dl>{Object.entries(review.plan).map(([key,value]) =>
        <div key={key}><dt><strong>{key}</strong></dt><dd style={{margin:"4px 0 16px",whiteSpace:"pre-wrap"}}>{String(value)}</dd></div>
      )}</dl> : <p>Waiting for a project plan.</p>}
      {review.artifact && <p>Artifact SHA-256 · {review.artifact}</p>}
      {review.duty === "owner" && review.state === "review" && <>
        {control("approve","Approve Test plan",{target:"Test"})}
        {control("deny","Deny plan",{target:"Test"})}
      </>}
      {review.duty === "owner" && review.state === "candidate" &&
        control("authorize_test_release","Authorize Test release",{target:"Test",sha256:review.artifact})}
      <h2>Discussion and history</h2>
      <form onSubmit={event => {event.preventDefault(); void submit("comment",{text:comment.trim()});}}>
        <textarea aria-label="Review comment" value={comment} onChange={e=>setComment(e.target.value)}
          rows={4} style={{width:"100%",fontSize:16}} />
        <button disabled={busy || !comment.trim()}>Add comment</button>
      </form>
      {review.events.slice().reverse().map(event => <article key={event.operation}>
        <h3>{event.action.replaceAll("_"," ")}</h3>
        <p>{event.principal} · {new Date(event.recorded_at).toLocaleString()}</p>
        <pre style={{whiteSpace:"pre-wrap"}}>{JSON.stringify(event.payload,null,2)}</pre>
      </article>)}
    </>}
  </main>;
}
