// Runs only on same-origin tool pages. Origin, source, request id and key must all match.
// The server verifies a separate secret, not merely the public OIDC state.
export const platformStorageScript = `(()=>{
 const root=document.getElementById('platform-storage');
 const status=document.getElementById('storage-status');
 if(!root||!status)return;
 const d=root.dataset;
 const fail=()=>{status.textContent='Canvas browser storage is unavailable. Close this window and reopen the activity from Canvas in a full window. Do not retry from this page.';status.setAttribute('role','alert');};
 // A top-level window has no platform frame beside it, but its cookies are
 // first-party, so the launch continues on the cookie set with this page.
 const proceed=()=>location.replace(d.redirect);
 if(d.mode==='put'&&window.parent===window)return proceed();
 let target;
 try{target=d.target==='_parent'?window.parent:window.parent.frames[d.target];}catch{}
 // Without storage the browser may still hold the cookie. Only the server
 // decides: it refuses a launch that has neither proof.
 if(!target||target===window)return d.mode==='put'?proceed():fail();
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
     await request('lti.put_data',d.proof).catch(()=>{});
     proceed();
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

/**
 * Opens the activity from a page of our own. The storage form above posts to this
 * site, and Chrome applies that page's form-action rule to every redirect that
 * follows, so a direct 303 to an outside activity would be blocked.
 */
export const forwardScript = `(()=>{const link=document.getElementById('forward-link');if(link)location.replace(link.href);})();`;
