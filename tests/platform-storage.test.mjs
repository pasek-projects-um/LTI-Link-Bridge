import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {platformStorageScript} from '../src/platform-storage.ts';
const PROOF='p'.repeat(27),CANVAS='https://sso.example';
/** Run the page script in a pretend browser and report where it goes. */
async function run({mode,framed=true,answer}){
  const went={to:null,submitted:false,proof:null},status={textContent:'',setAttribute(){}},listeners=new Set();
  const window={addEventListener:(_,f)=>listeners.add(f),removeEventListener:(_,f)=>listeners.delete(f)};
  const frame={postMessage(message,origin){
    assert.equal(origin,CANVAS);
    const reply=answer?.(message);
    if(reply)queueMicrotask(()=>{for(const f of [...listeners])f({origin:reply.origin??CANVAS,source:frame,data:{subject:message.subject+'.response',message_id:message.message_id,key:message.key,...reply}});});
  }};
  window.parent=framed?{frames:{post_message_forwarding:frame}}:window;
  if(!framed)window.frames={};
  const elements={'platform-storage':{dataset:{mode,target:'post_message_forwarding',origin:CANVAS,key:'bridge:s',proof:PROOF,redirect:'https://canvas.example/authorize'}},
    'storage-status':status,'storage-proof':{set value(v){went.proof=v;}},'storage-form':{submit(){went.submitted=true;}}};
  vm.runInNewContext(platformStorageScript,{window,crypto:globalThis.crypto,clearTimeout,setTimeout:f=>setTimeout(f,20),
    document:{getElementById:id=>elements[id]},location:{replace:to=>{went.to=to;}}});
  await new Promise(r=>setTimeout(r,60));
  return {...went,status:status.textContent};
}
test('a launch in a new tab continues at once instead of asking for a frame that is not there',async()=>{
  assert.equal((await run({mode:'put',framed:false})).to,'https://canvas.example/authorize');
});
test('an embedded launch stores its proof, and continues even if storage is refused or silent',async()=>{
  const seen=[];
  assert.equal((await run({mode:'put',answer:m=>{seen.push(m);return {value:m.value};}})).to,'https://canvas.example/authorize');
  assert.equal(seen[0].value,PROOF);
  for(const answer of [()=>({error:{code:'denied'}}),()=>null])assert.equal((await run({mode:'put',answer})).to,'https://canvas.example/authorize');
});
test('the proof is submitted only when the registered Canvas frame returns it',async()=>{
  const good=await run({mode:'get',answer:()=>({value:PROOF})});
  assert.deepEqual([good.submitted,good.proof],[true,PROOF]);
  for(const answer of [()=>null,()=>({value:null}),()=>({value:PROOF,origin:'https://attacker.example'}),()=>({value:PROOF,key:'other'}),()=>({value:PROOF,message_id:'other'})]){
    const bad=await run({mode:'get',answer});
    assert.equal(bad.submitted,false);assert.match(bad.status,/unavailable/);
  }
  assert.equal((await run({mode:'get',framed:false})).submitted,false);
});
