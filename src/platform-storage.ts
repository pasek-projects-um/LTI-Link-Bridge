// Runs only on same-origin tool pages. Origin, source, request id and key must all match.
// The server verifies a separate secret, not merely the public OIDC state.
export const platformStorageScript = `(()=>{
 const root=document.getElementById('platform-storage');
 const status=document.getElementById('storage-status');
 if(!root||!status)return;
 const d=root.dataset;
 const fail=()=>{status.textContent='Canvas browser storage is unavailable. Close this window and reopen the activity from Canvas in a full window. Do not retry from this page.';status.setAttribute('role','alert');};
 let target;
 try{target=d.target==='_parent'?window.parent:window.parent.frames[d.target];}catch{return fail();}
 if(!target||target===window)return fail();
 function request(subject,value){
   return new Promise((resolve,reject)=>{
     const message_id=crypto.randomUUID();
     const message={subject,message_id,key:d.key};
     if(subject==='lti.put_data')message.value=value;
     const listener=e=>{
       const m=e.data;
       if(e.origin!==d.origin||e.source!==target||!m||m.subject!==subject+'.response'||m.message_id!==message_id)return;
       if(m.error){done();reject(new Error('storage denied'));return;}
       if(m.key!==d.key)return;
       done();resolve(m.value);
     };
     const timer=setTimeout(()=>{done();reject(new Error('storage timeout'));},5000);
     function done(){clearTimeout(timer);window.removeEventListener('message',listener);}
     window.addEventListener('message',listener);
     try{target.postMessage(message,d.origin);}catch(e){done();reject(e);}
   });
 }
 (async()=>{
   if(d.mode==='put'){
     if(await request('lti.put_data',d.proof)!==d.proof)throw Error('storage write mismatch');
     location.replace(d.redirect);
   }else{
     const proof=await request('lti.get_data');
     if(typeof proof!=='string'||!/^[A-Za-z0-9_-]{27}$/.test(proof))throw Error('storage proof absent');
     // Best effort clear; state consumption is enforced atomically server-side.
     request('lti.put_data',null).catch(()=>{});
     document.getElementById('storage-proof').value=proof;
     document.getElementById('storage-form').submit();
   }
 })().catch(fail);
})();`;
