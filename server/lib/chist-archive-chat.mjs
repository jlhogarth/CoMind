import Fastify from 'fastify';
import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';

const uuid = z.string().uuid();
const id = z.string().min(1).max(128);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const source = z.object({importId:uuid, conversationId:id, selectedBranch:id, topologyHash:hash,
  sourceHash:hash, archiveHash:hash, certifiedAt:z.string().datetime({offset:true})}).strict();
const open = z.object({source}).strict();
const append = z.object({source, conversationId:uuid, content:z.string().max(100000).refine(s=>s.trim().length>0),
  turnKey:hash}).strict();
const denied = () => Object.assign(new Error('Selection unavailable'), {statusCode:404});

// Compose only inside a protected Test ingress. authenticate and lookup implement the #633
// server-side contract. lookup must read current enrollment on the supplied transaction.
// transaction commits before resolving and rolls back on throw. No client-chosen project.
export function createArchiveChat({origin, authenticate, lookup, transaction, registerConversationRoutes}) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw Error('HTTPS origin required');
  const current = new AsyncLocalStorage();
  const cfr = Fastify();
  const query = (sql, args) => current.getStore().query(sql, args);
  registerConversationRoutes(cfr, query, async (cid, run) => {
    const {rows} = await query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) as acquired',[cid]);
    return rows[0].acquired ? {acquired:true, value:await run(query)} : {acquired:false};
  });
  // The legacy registrations are private. Only fixed method/path pairs below reach them.
  const app = Fastify({bodyLimit:512000});
  app.addHook('onClose', async () => cfr.close());
  app.post('/api/chist/chat', async (request, reply) => {
    reply.header('Cache-Control','private, no-store');
    if (request.headers.origin !== origin || request.headers['sec-fetch-site'] === 'cross-site') throw denied();
    const parsed = z.union([open,append]).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({error:'Invalid branch request'});
    const intent = parsed.data;
    const context = await authenticate(request);
    if (!uuid.safeParse(context?.ownerId).success || !uuid.safeParse(context?.projectId).success) throw denied();
    const {ownerId,projectId} = context;
    return transaction(async tx => current.run(tx, async () => {
      const enrollment = await lookup(tx,context);
      const active = () => enrollment?.enabled === true && enrollment.environment === 'test' &&
        enrollment.ownerId === ownerId && enrollment.projectId === projectId &&
        Number.isFinite(enrollment.expiresAt) && enrollment.expiresAt > Date.now();
      if (!active()) throw denied();
      const ref = intent.source;
      // Serialize first opens before taking the read-committed certificate snapshot.
      const key = JSON.stringify([ownerId,projectId,...Object.values(ref)]);
      await query('select pg_advisory_xact_lock(hashtextextended($1,640))',[key]);
      const {rows:[selection]} = await query(
        `select p.org_id, comind_chist_console_test.read_history($1,null,$3,$4) as history
         from comind.cm_project p where p.project_id=$2 and p.project_code='COMIND'
         and p.project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0' and p.org_id is not null`,
        [ownerId,projectId,ref.conversationId,ref.selectedBranch]);
      if (!Object.entries(ref).every(([k,v]) => selection?.history?.[k] === v)) throw denied();
      const args = [ownerId,projectId,JSON.stringify(ref)];
      const {rows:[prior]} = await query(
        `select b.conv_id from comind_chist_console_test.chat_branch b
         join comind.cm_conversation c using(conv_id)
         where b.owner_id=$1 and b.project_id=$2 and b.source_ref=$3 and c.project_id=b.project_id
         and c.org_id=$4 and c.source='live'`, [...args,selection.org_id]);
      let cid = prior?.conv_id;
      if ('conversationId' in intent && intent.conversationId !== cid) throw denied();
      if (!cid) {
        const {rows:[row]} = await query(
          "insert into comind.cm_conversation(org_id,project_id,source,title) values($1,$2,'live',$3) returning conv_id",
          [selection.org_id,projectId,'Certified branch continuation']);
        cid = row.conv_id;
        await query('insert into comind_chist_console_test.chat_branch(owner_id,project_id,source_ref,conv_id) values($1,$2,$3,$4)',[...args,cid]);
      }
      const path = '/api/conversations/'+cid;
      if ('turnKey' in intent) {
        const saved = await cfr.inject({method:'POST',url:path+'/messages',headers:{'x-cfr-turn':intent.turnKey},
          payload:{role:'user',content:intent.content}});
        if (saved.statusCode !== 201) throw Object.assign(new Error('Turn could not be saved'),{statusCode:saved.statusCode});
      }
      const detail = await cfr.inject({method:'GET',url:path});
      if (detail.statusCode !== 200 || !active()) throw denied();
      return {conversationId:cid,source:ref,messages:detail.json().messages.map(({msg_id,role,content})=>({msg_id,role,content}))};
    }));
  });
  app.setErrorHandler((error,request,reply) => {
    const status = error.statusCode ?? 503;
    reply.header('Cache-Control','private, no-store').code(status).send({error:status===409?'Turn conflict':'Branch chat unavailable'});
  });
  return app;
}
