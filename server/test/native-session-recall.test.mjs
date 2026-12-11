import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyRecall } from '../lib/native-session-recall.mjs';
const token = 'CM632-' + 'a'.repeat(32);
const binding = {ownerId:'fixture',projectId:'fixture',enabled:true,historyStoreId:'histstore_test',memoryStoreId:'memstore_test'};
const source = {session_id:'a',item_id:'original',recall_user_item_id:'question'};
const msg = (id,role,text) => ({ id,role,type:'message',status:'completed',content:[{type:role === 'user'?'input_text':'output_text',text}] });
function fixture(change = () => {}) {
  const items = [msg('question','user','What was my code?'),
    {type:'function_call',name:'history.search',call_id:'call'},
    {type:'function_call_output',status:'completed',call_id:'call',output:[{text:JSON.stringify({hits:[{ref:{session_id:'a',item_id:'original'},snippet:token}]})}]},
    msg('answer','assistant',token)];
  change(items);
  return async path => {
    const entries = path.startsWith('/history_stores/') ? [{id:'a'},{id:'b'}] :
      path.startsWith('/sessions/a/items') ? [msg('original','user',token)] : items;
    return {data:entries,has_more:false};
  };
}
const verify = read => verifyRecall(binding,binding,source,'b',read);
test('distinct session cites original and produces blind answer', async () => {
  assert.equal((await verify(fixture())).answerItem,'answer');
});
test('rejects leaked input, unlinked output, reordered answer and wrong owner', async () => {
  for (const change of [items => {items[0]=msg('question','user',token);},
    items => {items[2].call_id='other';}, items => {items.reverse();}]) {
    await assert.rejects(verify(fixture(change)));
  }
  await assert.rejects(verifyRecall(binding,{...binding,ownerId:'other'},source,'b',async()=>assert.fail('unauthorized read')), /mismatch/);
});

test('internal input ID requires exact unique source and same-turn reply anchor', async () => {
  const paired = (override = {}) => {
    const read = fixture(items => {
      items[2].output[0].text = JSON.stringify({partial:false,hits:[
        {ref:{session_id:'a',turn_id:'t',item_id:'msg_input_'+'a'.repeat(36)},snippet:token},
        {ref:{session_id:'a',turn_id:'t',item_id:'reply',...override},snippet:token}
      ]});
    });
    return path => path.startsWith('/sessions/a/items') ? {has_more:false,data:[
      {...msg('original','user',token),turn_id:'public'},
      {...msg('reply','assistant',token),turn_id:'public'}]} : read(path);
  };
  assert.equal((await verify(paired())).alias.commonReply,'reply');
  for (const bad of [{session_id:'b'},{item_id:'other'},{turn_id:'other'}]) {
    await assert.rejects(verify(paired(bad)));
  }
});
