// Isolated contract test. Never use its ephemeral identities as hosted grants.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'

import {readFileSync} from 'node:fs'
const roles = ["Admin Board Delegate","ATLAS","Branding Strategist","CoMind Facilitator","Comms Agent","Compliance Advisor","Console Usability Auditor","FORGE","Insight Synthesizer","PROOF","RADAR","Scout","Security Hawk","SENTRY","SYNAPSE","Ticket Manager","VAULT"]
const required = ['api.create','api.call','mcp.create','mcp.call','inputs.read',
  'output.write','receipt.read','checkpoint.write','review','stop','budget','host']
function ready(g, now) {
  return g && !g.stopped && g.test && g.until > now + 1 && g.review !== g.role &&
    required.every(scope => g.scopes.has(scope))
}
function tool(name) {
  return {name,description:'Read the authorized Test operation result',
    inputSchema:{type:'object',properties:{},additionalProperties:false}}
}
if(process.argv.includes('--stdio')) {
  // A separate stdio process exposes only its own generated Test endpoint.
  let state=0
  const name=process.env.TEST_TOOL
  for await(const line of createInterface({input:process.stdin})) {
    const {id,method,params}=JSON.parse(line)
    let result
    if(method==='initialize' && !state && params.protocolVersion==='2025-03-26'){
      state=1
      result={protocolVersion:'2025-03-26',capabilities:{tools:{}},
        serverInfo:{name:'isolated-test',version:'1.0.0'}}
    } else if(method==='notifications/initialized' && state===1){state=2;continue}
    else if(state===2 && method==='tools/list') result={tools:[tool(name)]}
    else if(state===2 && method==='tools/call' && params.name===name &&
      Object.keys(params.arguments).length===0) {
      const res=await fetch(process.env.TEST_URL,{headers:{authorization:process.env.TEST_AUTH},redirect:'error',signal:AbortSignal.timeout(2000)})
      result={content:[{type:'text',text:await res.text()}],isError:!res.ok}
    } else { console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32602,message:'Denied'}})); continue }
    console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
  }
} else {
  const contracts=process.argv[2]?JSON.parse(readFileSync(process.argv[2],'utf8')):null
  if(contracts) {
    assert.equal(contracts.length,roles.length)
    assert.equal(new Set(contracts.map(c=>c.task_id)).size,roles.length)
  }
  const routes=new Map()
  const server=createServer((req,res)=>{
    const g=routes.get(req.url)
    if(req.method!=='GET'|| !g || !ready(g,g.now) || req.headers.authorization!==g.auth) {
      res.writeHead(403);res.end('denied');return
    }
    res.setHeader('content-type','application/json')
    res.end(JSON.stringify({role:g.role,operation:g.operation}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  let checks=0
  try {
    for(const [index,role] of roles.entries()){
      const g={role,review:roles[(index+1)%roles.length],test:true,until:170,
        auth:'Bearer '+randomUUID(),now:0,scopes:new Set(required)}
      for(const scope of required) {
        g.scopes.delete(scope);assert.equal(ready(g,0),false);g.scopes.add(scope)
      }
      assert.equal(ready({...g,review:role},0),false)
      assert.equal(ready({...g,test:false},0),false)
      assert.equal(ready(g,169),false)
      assert(ready(g,0))
      const contract=contracts?.find(c=>c.display_name===role)
      const path='/test/'+(contract?.task_id??randomUUID()), name=contract?.spec.tool.name??'receipt_'+index
      if(contracts){
        assert(contract?.ok)
        assert.equal(contract.spec.task,contract.task_id)
        assert.equal(name,'receipt_'+contract.task_id.replaceAll('-',''))
        assert.deepEqual(contract.spec.tool,tool(name))
        assert.equal(contract.spec.api.paths[path].get.operationId,name)
        assert.deepEqual(contract.spec.api.paths[path].get.security,[{taskBearer:[]}])
      }
      routes.set(path,g)
      const url='http://127.0.0.1:'+server.address().port+path
      assert.equal((await fetch(url)).status,403)
      const child=spawn(process.execPath,[import.meta.filename,'--stdio'],{
        env:{TEST_URL:url,TEST_AUTH:g.auth,TEST_TOOL:name},stdio:['pipe','pipe','inherit']})
      const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
      let seq=0
      async function rpc(method,params={},notify=false) {
        const id=notify?undefined:++seq
        child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
        if(notify)return
        const msg=JSON.parse((await lines.next()).value)
        assert.equal(msg.id,id);return msg
      }
      try{
        assert((await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}})).result)
        await rpc('notifications/initialized',{},true)
        assert.deepEqual((await rpc('tools/list')).result.tools,[tool(name)])
        assert((await rpc('tools/call',{name:'other',arguments:{}})).error)
        const call=()=>rpc('tools/call',{name,arguments:{}})
        for(let hour=0;hour<168;hour++) {
          g.now=hour;g.operation=contract?.task_id??randomUUID()
          assert(ready(g,hour))
          const out=(await call()).result
          assert.equal(out.isError,false)
          assert.deepEqual(JSON.parse(out.content[0].text),{role,operation:g.operation})
          checks++
        }
        g.stopped=true;assert((await call()).result.isError)
        g.stopped=false;g.until=g.now;assert((await call()).result.isError)
      } finally { routes.delete(path);child.stdin.end();child.kill() }
    }
    assert.equal(checks,2856)
    console.log({profiles:roles.length,virtualHours:168,checks,missingScopeDenials:roles.length*required.length})
  } finally {server.closeAllConnections();server.close()}
}
