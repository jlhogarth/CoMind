"use client";
import { useEffect, useRef, useState } from "react";

export type CertifiedSource = {
  importId: string; conversationId: string; selectedBranch: string; topologyHash: string;
  sourceHash: string; archiveHash: string; certifiedAt: string;
};
type Live = {conversationId: string; messages: {msg_id: string; role: string; content: string}[]};

export function BranchChat({source, token}: {source: CertifiedSource; token: string}) {
  const [live,setLive] = useState<Live | null>(null);
  const [draft,setDraft] = useState("");
  const [status,setStatus] = useState("");
  const [busy,setBusy] = useState(false);
  const pending = useRef<{turnKey:string;content:string} | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function send(turn: boolean) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      let body: object = {source};
      if (turn && live) {
        pending.current ??= {content:draft,turnKey:Array.from(crypto.getRandomValues(new Uint8Array(32)),
          byte => byte.toString(16).padStart(2,"0")).join("")};
        body = {source,conversationId:live.conversationId,...pending.current};
      }
      const response = await fetch("/api/chist/chat",{method:"POST",cache:"no-store",redirect:"error",
        headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
        body:JSON.stringify(body),signal:controller.signal});
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if (response.status === 409) {pending.current=null; setLive(null);}
        if ([401,403,404].includes(response.status)) {setLive(null); pending.current=null; setDraft("");}
        throw Error(response.status === 409 ? "Turn conflict. Reopen the conversation to review it." : "Branch chat unavailable.");
      }
      const data: Live = await response.json();
      if (controller.signal.aborted) return;
      setLive(data);
      if (turn) {pending.current=null; setDraft("");}
      setStatus("");
    } catch (error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : "Request interrupted.");
    } finally {request.current=null; if (!controller.signal.aborted) setBusy(false);}
  }
  return <section aria-label="CoMind Chat">
    <button disabled={busy} onClick={()=>void send(false)}>Open or reopen in CoMind Chat</button>
    {live && <>
      <h3>CoMind Chat</h3>
      <ol>{live.messages.map(m=><li key={m.msg_id}><strong>{m.role}</strong><pre>{m.content}</pre></li>)}</ol>
      <label>New Test turn<textarea value={draft} readOnly={busy || !!pending.current}
        onChange={event=>setDraft(event.target.value)} maxLength={100000}/></label>
      <button disabled={busy || !draft.trim()} onClick={()=>void send(true)}>{pending.current ? "Retry save" : "Save turn"}</button>
    </>}
    <p role="status">{status}</p>
  </section>;
}
