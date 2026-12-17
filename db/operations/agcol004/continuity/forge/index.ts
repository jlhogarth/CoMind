import postgres from "npm:postgres@3.4.7";
import {authenticate} from "./identity.ts";

const origin = "https://sbgfuanxiqepcoboxzcl.supabase.co";
const endpoint = origin + "/functions/v1/agcol004-forge-test";
const task = "54002b34-4f56-44e4-aa7e-d78b4bb485aa";
const target = "4f4ba268bf2c11fc044e5daa089e21eaf2932bf9a50fe56505099732e4b427bc";
const db = postgres(Deno.env.get("SUPABASE_DB_URL")!, {prepare:false, max:1, connect_timeout:5});
const reply = (body:unknown, status=200) => Response.json(body, {status, headers:{"Cache-Control":"no-store"}});

Deno.serve(async req => {
  if (req.method !== "POST" || req.headers.has("origin") || Deno.env.get("SUPABASE_URL") !== origin ||
      !req.headers.get("content-type")?.startsWith("application/json") ||
      Number(req.headers.get("content-length") ?? Infinity) > 20000) return reply({}, 403);
  let identity;
  try { identity = await authenticate(req, endpoint); } catch { return reply({}, 401); }
  try {
    const {task: requested, action, epoch, token, draft} = await req.json();
    if (requested !== task || !["status", "interrupt", "recover", "submit"].includes(action)) return reply({}, 400);
    if (action === "submit" && (epoch !== 2 || typeof token !== "string" ||
        typeof draft !== "string" || draft.length < 80 || draft.length > 4000)) return reply({}, 400);
    return await db.begin(async tx => {
      const [admission] = await tx`select 1 from agcol004.forge_host_admission
        where run_id=${identity.runId} and revision=${identity.sha} and task_id=${task} and target=${target}
        and revoked_at is null and expires_at>clock_timestamp() for share`;
      if (!admission) return action === "status" ? reply({identity:"verified", task, admitted:false}) : reply({},403);
      const [output] = await tx`select digest from agcol004.private_output where task_id=${task} and target=${target}
        and digest=encode(sha256(convert_to(body,'UTF8')),'hex')`;
      if (action === "status") return reply({identity:"verified",task,admitted:true,done:!!output,digest:output?.digest});
      if (output) return reply({},409);
      const [scope] = await tx`select profile_id from agcol004.work_scope where task_id=${task} and target=${target}
        and principal='agcol004_6bd538e50ff84a6ab7d31c4d1472b61b' and deadline>clock_timestamp()`;
      if (!scope) return reply({},403);
      const claiming = action === "interrupt" || action === "recover";
      if (claiming) {
        const priorEpoch = action === "interrupt" ? 0 : 1;
        const [eligible] = await tx`select 1 from comind.cm_foundry_work_lease
          where task_id=${task} and fencing_epoch=${priorEpoch} and attempt_count=${priorEpoch}
          and ((${priorEpoch}=0 and state='ready') or
               (${priorEpoch}=1 and state='leased' and lease_expires_at<=clock_timestamp()))
          for update`;
        if (!eligible) return reply({wait:true});
      }
      const inbox = claiming ? await tx`select i.source_event,i.digest,e.claim,e.evidence_refs
        from agcol004.inbox i join agcol004.delivery_scope d on d.source_event=i.source_event
        and d.recipient_task=i.recipient_task and d.digest=i.digest
        join comind.cm_foundry_deliberation_event e on e.deliberation_event_id=i.source_event
        where i.recipient_task=${task} and d.recipient_profile=${scope.profile_id}
        and not exists(select 1 from agcol004.operator_branch b where b.source_event=i.source_event and b.disposition='deny')
        order by i.delivered_at` : [];
      await tx`set local role agcol004_6bd538e50ff84a6ab7d31c4d1472b61b`;
      if (claiming) {
        const [row] = await tx`select agcol004.work_private(${task}::uuid) as claim`;
        return reply(row.claim ? {...row.claim, inbox} : {wait:true});
      }
      const [row] = await tx`select agcol004.work_private(${task}::uuid,${epoch}::bigint,${token}::uuid,${draft}) as receipt`;
      if (row.receipt?.stored !== task) throw Error("receipt mismatch");
      await tx`reset role`;
      const [stored] = await tx`select digest from agcol004.private_output where task_id=${task} and target=${target}`;
      return reply({digest:stored.digest});
    });
  } catch { return reply({},409); }
});
