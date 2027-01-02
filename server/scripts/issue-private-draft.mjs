// Private #643 service process. Run only inside the independently enrolled issuer.
// Input and receipts stay on private pipes. No command line credentials or retries.
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import pg from 'pg'
const cwd=fileURLToPath(new URL('../../db/operations/agcol004/continuity/forge/',import.meta.url))
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
let phase='input'
let client
try {
  let data=''
  for await(const part of process.stdin.setEncoding('utf8')){
    data+=part
    if(Buffer.byteLength(data)>20000)throw Error()
  }
  const {task,clearance,qualification}=JSON.parse(data)
  if(!uuid.test(task)||!uuid.test(clearance))throw Error()
  phase='qualification'
  const result=spawnSync('python3',['-B','-c',
    'import json,sys; from qualify_work import qualify_envelope; p=json.load(sys.stdin); qualify_envelope(p["qualification"],p["task"])'],
    {cwd,input:JSON.stringify({qualification,task}),env:{PATH:process.env.PATH,PYTHONNOUSERSITE:'1'},timeout:20000})
  if(result.status!==0)throw Error()
  phase='identity'
  const user=process.env.FOUNDRY_ISSUER_USER
  const password=process.env.FOUNDRY_ISSUER_PASSWORD
  if(!user||!password||process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error()
  client=new pg.Client({host:'db.sbgfuanxiqepcoboxzcl.supabase.co',port:5432,database:'postgres',user,password,
    ssl:{rejectUnauthorized:true,ca:readFileSync(process.env.FOUNDRY_ISSUER_CA,'utf8')},
    connectionTimeoutMillis:5000,statement_timeout:10000,application_name:'foundry648-independent-issuer'})
  await client.connect()
  phase='issuance'
  const {rows}=await client.query('select foundry648.issue_private($1::uuid,$2::jsonb) as grant_id',[clearance,qualification])
  if(rows.length!==1||!uuid.test(rows[0].grant_id))throw Error()
  process.stdout.write(JSON.stringify({task,clearance,...rows[0]})+'\n')
} catch {
  console.error('Private issuer stopped at '+phase+'. Reconcile the exact request before another attempt.')
  process.exitCode=1
} finally {await client?.end()}
