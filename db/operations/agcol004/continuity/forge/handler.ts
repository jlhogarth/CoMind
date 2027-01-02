import type postgres from "npm:postgres@3.4.7";
import {canonical, verifiedEnvelope, verifyDecision} from "./proof_ballot.ts";
const legacyTask = "54002b34-4f56-44e4-aa7e-d78b4bb485aa";
const reply = (body:unknown, status=200) => Response.json(body, {status, headers:{"Cache-Control":"no-store"}});

type Identity = {lane:string,runId:string,sha:string};
export async function handle(req:Request, db:ReturnType<typeof postgres>, authenticate:()=>Promise<Identity>, registeredTest:boolean) {
  if (req.method !== "POST" || req.headers.has("origin") || !registeredTest ||
      !req.headers.get("content-type")?.startsWith("application/json") ||
      Number(req.headers.get("content-length") ?? Infinity) > 20000) return reply({}, 403);
  let identity;
  try { identity = await authenticate(); } catch { return reply({}, 401); }
  try {
    const payload = await req.json();
    const {task: requested, action, epoch, token, draft} = payload;
    if (requested === legacyTask || (requested !== undefined && typeof requested !== "string")) return reply({},400);
    if (identity.lane === "proof") {
      if (!["review_status","inspect","ballot","review"].includes(action)) return reply({},403);
      return await db.begin(async tx => {
        const [grant] = await tx`select run_id,task_id,target,request_id,signed_ballot,qualification_envelope
          from agcol004.forge_host_admission
          where reviewer_run_id=${identity.runId} and revision=${identity.sha}
          and run_id in (select run_id from foundry648.current_private_admission)
          and request_id is not null and expires_at>clock_timestamp() and revoked_at is null for update`;
        if (!grant) return action === "review_status" ? reply({identity:"verified",task:null,admitted:false}) : reply({},403);
        const {task_id:task,target} = grant;
        if (requested !== undefined && requested !== task) return reply({},403);
        if (action === "review_status") return reply({identity:"verified",task,admitted:true,qualification:grant.qualification_envelope});
        if (requested !== task) return reply({},403);
        const [input] = await tx`select p.body, p.digest, snapshot.brief, snapshot.evidence
          from agcol004.private_output p join comind.cm_task t using(task_id)
          join agcol004.forge_recovery_input snapshot on snapshot.task_id=p.task_id
            and snapshot.output_digest=p.digest and snapshot.author_run=${grant.run_id} and snapshot.epoch=p.epoch
          join comind.cm_foundry_work_lease l on l.task_id=p.task_id
          join comind.cm_foundry_capability_grant g on g.grant_id=p.grant_id
          where p.task_id=${task} and p.target=${target} and p.request_id=${grant.request_id} and p.epoch=2 and l.fencing_epoch=p.epoch
          and l.state='completed' and t.status='done' and g.revoked_at is not null
          and g.scope=jsonb_build_object('task_id',p.task_id,'target_ref',p.target,'request_id',${grant.request_id}::uuid)
          and p.profile_id='6bd538e5-0ff8-4a6a-b7d3-1c4d1472b61b'
          and p.digest=encode(sha256(convert_to(p.body,'UTF8')),'hex')`;
        if (!input) return reply({wait:true});
        const [prior] = await tx`select digest,verdict,findings,author_run,reviewer_run from agcol004.forge_review_receipt
          where task_id=${task}`;
        const item = {body:input.body,digest:input.digest,brief:input.brief,evidence:input.evidence,
          task,author:String(grant.run_id),ballot:grant.signed_ballot};
        if (action === "inspect" && !prior) return reply(item);
        if (action === "ballot") {
          // Serialize the first write with inspection and review. A ballot alone is never a verdict receipt.
          const ballot = payload.ballot;
          await verifyDecision({...item,ballot},grant.qualification_envelope,identity.runId,identity.sha);
          if (grant.signed_ballot !== null) {
            if (canonical(grant.signed_ballot) !== canonical(ballot)) return reply({},409);
            return reply({stored:true,digest:input.digest,replay:true});
          }
          if (prior) return reply({},409);
          const stored = await tx`update agcol004.forge_host_admission set signed_ballot=${tx.json(ballot)}
            where run_id=${grant.run_id} and reviewer_run_id=${identity.runId} and revision=${identity.sha}
              and task_id=${task} and request_id=${grant.request_id} and signed_ballot is null
              and revoked_at is null and expires_at>clock_timestamp()
              and run_id in (select run_id from foundry648.current_private_admission)
            returning signed_ballot`;
          if (stored.length !== 1 || canonical(stored[0].signed_ballot) !== canonical(ballot))
            throw Error("ballot not confirmed");
          return reply({stored:true,digest:input.digest,replay:false});
        }
        // Under the admission lock, derive the only permissible decision from the signed ballot.
        const {verdict,findings} = await verifyDecision(item,grant.qualification_envelope,identity.runId,identity.sha);
        if (action === "review" && (payload.digest !== input.digest || payload.verdict !== verdict ||
            canonical(payload.findings) !== canonical(findings))) return reply({},400);
        if (prior) {
          if (String(prior.author_run) !== item.author || String(prior.reviewer_run) !== identity.runId ||
              prior.digest !== input.digest || prior.verdict !== verdict ||
              canonical(prior.findings) !== canonical(findings)) return reply({},409);
          return reply({...item,recorded:true,verdict,findings});
        }
        const rows = await tx`insert into agcol004.forge_review_receipt
          (task_id,author_run,reviewer_run,profile_id,digest,verdict,findings)
          select ${task},${grant.run_id},${identity.runId},'30c14d03-745e-48c4-9e77-d0cc45ff4795',
                  ${input.digest},${verdict},${tx.json(findings)}
          from agcol004.forge_host_admission where run_id=${grant.run_id}
            and revoked_at is null and expires_at>clock_timestamp()
            and run_id in (select run_id from foundry648.current_private_admission)
          on conflict (task_id) do nothing returning digest,verdict`;
        return rows.length === 1 ? reply({...item,recorded:true,findings,...rows[0]}) : reply({},409);
      });
    }
    if (identity.lane !== "forge") return reply({},403);
    if (!["status", "interrupt", "recover", "submit"].includes(action)) return reply({}, 400);
    if (action === "submit" && (epoch !== 2 || typeof token !== "string" ||
        typeof draft !== "string" || draft.length < 80 || draft.length > 4000)) return reply({}, 400);
    return await db.begin(async tx => {
      const [admission] = await tx`select task_id,target,request_id,qualification_envelope
        from agcol004.forge_host_admission where run_id=${identity.runId} and revision=${identity.sha}
        and run_id in (select run_id from foundry648.current_private_admission)
        and request_id is not null and revoked_at is null and expires_at>clock_timestamp() for share`;
      if (!admission) return action === "status" ? reply({identity:"verified",task:null,admitted:false}) : reply({},403);
      const {task_id:task,target} = admission;
      if (requested !== undefined && requested !== task) return reply({},403);
      if (action !== "status" && requested !== task) return reply({},403);
      const [output] = await tx`select digest from agcol004.private_output where task_id=${task} and target=${target}
        and digest=encode(sha256(convert_to(body,'UTF8')),'hex')`;
      if (action === "status") return reply({identity:"verified",task,admitted:true,done:!!output,digest:output?.digest,qualification:admission.qualification_envelope});
      if (output) return reply({},409);
      const qualification = await verifiedEnvelope(admission.qualification_envelope);
      if (qualification.signed.task !== task) return reply({},403);
      const [scope] = await tx`select profile_id from agcol004.work_scope where task_id=${task} and target=${target}
        and rid=${admission.request_id} and principal='agcol004_6bd538e50ff84a6ab7d31c4d1472b61b' and deadline>clock_timestamp()`;
      if (!scope) return reply({},403);
      const claiming = action === "interrupt" || action === "recover";
      if (claiming) {
        // A lost response can follow a committed claim. Only this admitted run may resume its snapshot.
        if (action === "recover") {
          const [existing] = await tx`select l.fencing_epoch as epoch,l.lease_token as token,
            snapshot.brief,snapshot.evidence as inbox
            from agcol004.forge_recovery_input snapshot
            join comind.cm_foundry_work_lease l using(task_id)
            where snapshot.task_id=${task} and snapshot.author_run=${identity.runId}
              and snapshot.epoch=2 and snapshot.output_digest is null
              and l.state='leased' and l.fencing_epoch=snapshot.epoch and l.attempt_count=2
              and l.worker_instance_id='agcol004_6bd538e50ff84a6ab7d31c4d1472b61b'
              and l.lease_token is not null and l.lease_expires_at>clock_timestamp()
            for share of l`;
          if (existing) return reply({...existing,epoch:Number(existing.epoch)});
        }
        const priorEpoch = action === "interrupt" ? 0 : 1;
        const [eligible] = await tx`select 1 from comind.cm_foundry_work_lease
          where task_id=${task} and fencing_epoch=${priorEpoch} and attempt_count=${priorEpoch}
          and ((${priorEpoch}=0 and state='ready') or
               (${priorEpoch}=1 and state='leased' and lease_expires_at<=clock_timestamp()))
          for update`;
        if (!eligible) return reply({wait:true});
      }
      const inbox = claiming ? await tx`select i.source_event as ref,i.digest,e.claim as text,e.evidence_refs
        from agcol004.inbox i join agcol004.delivery_scope d on d.source_event=i.source_event
        and d.recipient_task=i.recipient_task and d.digest=i.digest
        join comind.cm_foundry_deliberation_event e on e.deliberation_event_id=i.source_event
        where i.recipient_task=${task} and d.recipient_profile=${scope.profile_id}
        and not exists(select 1 from agcol004.operator_branch b where b.source_event=i.source_event and b.disposition='deny')
        order by i.delivered_at` : [];
      await tx`set local role agcol004_6bd538e50ff84a6ab7d31c4d1472b61b`;
      if (claiming) {
        const [row] = await tx`select agcol004.work_private(${task}::uuid) as claim`;
        if (row.claim && action === "recover") {
          await tx`reset role`;
          await tx`insert into agcol004.forge_recovery_input(task_id,author_run,epoch,brief,evidence)
            values (${task},${identity.runId},${row.claim.epoch},${row.claim.brief},${tx.json(inbox)})`;
        }
        return reply(row.claim ? {...row.claim, inbox} : {wait:true});
      }
      await tx`reset role`;
      const [snapshot] = await tx`select 1 from agcol004.forge_recovery_input where task_id=${task}
        and author_run=${identity.runId} and epoch=${epoch} and output_digest is null for update`;
      if (!snapshot) return reply({},403);
      await tx`set local role agcol004_6bd538e50ff84a6ab7d31c4d1472b61b`;
      const [row] = await tx`select agcol004.work_private(${task}::uuid,${epoch}::bigint,${token}::uuid,${draft}) as receipt`;
      if (row.receipt?.stored !== task) throw Error("receipt mismatch");
      await tx`reset role`;
      const [stored] = await tx`select digest from agcol004.private_output where task_id=${task} and target=${target}`;
      await tx`update agcol004.forge_recovery_input set output_digest=${stored.digest}
        where task_id=${task} and author_run=${identity.runId}`;
      return reply({digest:stored.digest});
    });
  } catch { return reply({},409); }
}
