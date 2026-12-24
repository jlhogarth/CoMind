"use client";

import { useEffect, useState } from "react";
import { AgentOperations } from "@/components/AgentOperations";
import type { AgentWorkSnapshot } from "@/lib/agent-work/server";

function timestamp(value: string | null) {
  return value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString() : "Not recorded";
}

export default function AgentWorkPage() {
  const [snapshot, setSnapshot] = useState<AgentWorkSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setRefresh(value => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/agent-work", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Agent work source unavailable");
        const data = await response.json() as AgentWorkSnapshot;
        setSnapshot(data); setError(null);
      } catch {
        if (!controller.signal.aborted) { setSnapshot(null); setError("Agent work source unavailable. Status is unknown."); }
      }
    }
    void load();
    return () => controller.abort();
  }, [refresh]);

  return <main className="hud-shell">
    <aside className="hud-sidebar">
      <a className="hud-brand" href="/">CoMind <span>Operator Console</span></a>
      <nav aria-label="Operator Console">
        <a href="/">Overview</a><a href="/activity">Activity HUD</a>
        <a href="/management-plane">L4A Management</a>
        <a className="active" href="/agent-work" aria-current="page">Agent work</a>
        <a href="/agent-work/memory-review">Memory review</a>
        <a href="https://approvals.comindinc.com">Approvals</a>
      </nav>
      <div className="hud-side-note">Durable Test evidence is the source. This view does not grant approval or restart work.</div>
    </aside>
    <section className="hud-content">
      <header className="hud-topbar"><div className="hud-breadcrumb">CoMind / Operator Console / Agent work</div></header>
      <div className="hud-heading"><div><p className="hud-eyebrow">AGCOL accountability</p><h1>Agent work</h1>
        <p>Where specialists worked, their latest recorded phase, and which claims need review.</p></div>
        <button className="hud-refresh" onClick={() => setRefresh(value => value + 1)}>Refresh</button></div>
      <div className="hud-data-note" role="status">Specialist execution history covers bounded Supabase Test runs.</div>
      <AgentOperations />
      {error && <div className="hud-read-error" role="alert">{error}</div>}
      {snapshot && <div className="hud-data-note">Latest {snapshot.coverage_limit}. Snapshot {timestamp(snapshot.generated_at)}. Source: Foundry lease and AGCOL evidence.</div>}
      {snapshot?.work.length === 0 && <p>No AGCOL Test runs were recorded within this source coverage.</p>}
      <div style={{ display: "grid", gap: "1rem", padding: "1rem 0" }}>
        {snapshot?.work.map(item => <article key={`${item.run_key}:${item.task_id}`} style={{ border: "1px solid #566678", borderRadius: 12, padding: "1rem", minWidth: 0 }}>
          <h2 style={{ overflowWrap: "anywhere" }}>{item.specialist_key} <small>({item.attention.replaceAll("_", " ")})</small></h2>
          <p>Run: <code>{item.run_key}</code> · Capability: {item.capability_code}</p>
          <p>Phase: {item.phase ?? "No observation"} · Lease: {item.lease_state ?? "Unknown"} · Last observation: {timestamp(item.observed_at)}</p>
          {item.lease_state === "leased" && <p>Lease expiry: {timestamp(item.lease_expires_at)}. An expired claim needs reconciliation before retry.</p>}
          {item.blocker_code && <p role="alert">Stop reason: {item.blocker_code}. Review the canonical evidence before resuming.</p>}
          <details><summary>Actual evidence and work history</summary>
            <p>Bounded Test fixture. Manifest recorded {timestamp(item.manifest_at)}. Task <code>{item.task_id}</code>, profile <code>{item.profile_id}</code>, fencing epoch {item.fencing_epoch ?? "Unknown"}.</p>
            <p>Manifest evidence <code>{item.manifest_id}</code>. Target resource <code style={{ overflowWrap: "anywhere" }}>{item.target_ref ?? "Not recorded"}</code>.</p>
            <h3>Recorded progress</h3>
            {item.progress_events.length === 0 ? <p>No progress events recorded.</p> : <ol>
              {item.progress_events.map(event => <li key={event.evidence_id}>
                <strong>{event.phase ?? "Unknown phase"}</strong> at {timestamp(event.at)}
                {event.code && <> · Stop code {event.code}</>}
                <br />Evidence <code>{event.evidence_id}</code>
              </li>)}
            </ol>}
            <h3>Governed tool receipt</h3>
            {item.result_proof ? <div>
              <p><strong>{item.result_proof.status ?? "Unknown status"}</strong> from {item.result_proof.source ?? "unknown source"} using {item.result_proof.tool_name ?? "unknown tool"} at {timestamp(item.result_proof.at)}.</p>
              <p>Resource <code style={{ overflowWrap: "anywhere" }}>{item.result_proof.resource ?? "Not recorded"}</code>.</p>
              <p>Latency {item.result_proof.latency_ms ?? "Unknown"} ms · Recorded tool cost {item.result_proof.cost_usd === null ? "Unknown" : `$${item.result_proof.cost_usd}`}.</p>
              <p>Result evidence <code>{item.result_ref}</code> · Execution context <code>{item.result_proof.execution_context_id}</code> · Adapter operation <code>{item.result_proof.adapter_operation_id}</code>.</p>
              <p>Request fingerprint <code style={{ overflowWrap: "anywhere" }}>{item.result_proof.request_fingerprint}</code><br />Result fingerprint <code style={{ overflowWrap: "anywhere" }}>{item.result_proof.result_fingerprint}</code></p>
              <p>Fingerprints identify the recorded fixture request and result. Raw output is not included in this view.</p>
            </div> : <p>No matching governed tool receipt in this projection. Result reference: <code>{item.result_ref ?? "None"}</code>.</p>}
            <p>Current lease: {item.lease_state ?? "Unknown"} · Last lease update {timestamp(item.lease_updated_at)} · Expiry {timestamp(item.lease_expires_at)}.</p>
          </details>
        </article>)}
      </div>
    </section>
  </main>;
}
