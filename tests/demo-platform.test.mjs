import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {createLocalJWKSet,jwtVerify,SignJWT} from 'jose';
import {demoFetch} from '../src/demo-platform.ts';
const platform='https://demo.example.test',bridge='https://bridge-demo.example.test';
const pair=generateKeyPairSync('rsa',{modulusLength:2048}),tool=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...pair.privateKey.export({format:'jwk'}),kid:'demo-test'};
const env={DEMO_PUBLIC_ORIGIN:platform,DEMO_BRIDGE_ORIGIN:bridge,DEMO_SESSION_SECRET:randomBytes(32).toString('base64url'),DEMO_ACCESS_PASSWORD:randomBytes(32).toString('base64url'),DEMO_PLATFORM_PRIVATE_JWK:JSON.stringify(jwk)};
const call=(path,init)=>demoFetch(new Request(platform+path,init),env,createLocalJWKSet({keys:[tool.publicKey.export({format:'jwk'})]}));
const post=(path,fields,origin=platform)=>call(path,{method:'POST',headers:{Origin:origin},body:new URLSearchParams(fields)});
const claim='https://purl.imsglobal.org/spec/lti/claim/',deep='https://purl.imsglobal.org/spec/lti-dl/claim/';
const hidden=(html,k)=>html.match(new RegExp('name="'+k+'" value="([^"]+)"'))?.[1];
async function access(){const res=await post('/access',{password:env.DEMO_ACCESS_PASSWORD});assert.equal(res.status,303);return res.headers.get('set-cookie').split(';')[0];}
async function signedLaunch(scenario,cookie){
 const begin=await call('/start?scenario='+scenario,{headers:{Cookie:cookie}});assert.equal(begin.status,303);
 const hint=new URL(begin.headers.get('location')).searchParams.get('login_hint');
 const q=new URLSearchParams({login_hint:hint,client_id:'bridge-demo-client',redirect_uri:bridge+'/lti/launch',scope:'openid',response_type:'id_token',response_mode:'form_post',prompt:'none',lti_message_hint:'synthetic-review',state:randomBytes(24).toString('base64url'),nonce:randomBytes(24).toString('base64url')});
 const req=await call('/authorize?'+q,{headers:{Cookie:cookie}});assert.equal(req.status,200);
 const token=hidden(await req.text(),'id_token');assert.ok(token);
 const {payload}=await jwtVerify(token,createLocalJWKSet({keys:[{...pair.publicKey.export({format:'jwk'}),kid:'demo-test'}]}),{issuer:platform,audience:'bridge-demo-client',algorithms:['RS256']});
 assert.equal(payload.nonce,q.get('nonce'));return {payload,q};
}
test('demo gates signing, exposes only public key and fixed synthetic identities',async()=>{
 assert.equal((await call('/start?scenario=student-one')).status,403);
 assert.equal((await post('/access',{password:'wrong'})).status,403);
 assert.equal((await post('/access',{password:env.DEMO_ACCESS_PASSWORD},'https://wrong.example')).status,403);
 const keys=await (await call('/jwks')).json();assert.equal(keys.keys[0].d,undefined);
 const cookie=await access();
 const one=await signedLaunch('student-one',cookie);
 assert.equal(one.payload.sub,'demo-student-one');assert.equal(one.payload[claim+'context'].id,'demo-course');assert.equal(one.payload.name,undefined);assert.equal(one.payload.email,undefined);
 assert.equal(one.payload[claim+'custom'].bridge_section_ids,'101');
 assert.equal((await call('/start?scenario=student-one&link=https://evil.test',{headers:{Cookie:cookie}})).status,400);
 const bad=new URLSearchParams(one.q);bad.set('redirect_uri','https://evil.test/steal');assert.equal((await call('/authorize?'+bad,{headers:{Cookie:cookie}})).status,403);
 const another=await access();assert.equal((await call('/authorize?'+one.q,{headers:{Cookie:another}})).status,403);
});
test('demo verifies Deep Linking return and rejects altered or foreign responses',async()=>{
 const cookie=await access(),{payload}=await signedLaunch('deep',cookie);
 assert.equal(payload[claim+'message_type'],'LtiDeepLinkingRequest');
 const data=payload[deep+'deep_linking_settings'].data;
 const key=tool.privateKey;
 const response=async d=>new SignJWT({[claim+'message_type']:'LtiDeepLinkingResponse',[claim+'version']:'1.3.0',[claim+'deployment_id']:'bridge-demo-deployment',[deep+'data']:d,[deep+'content_items']:[{type:'ltiResourceLink',url:bridge+'/lti/launch',custom:{bridge_link_id:'demo-activity'}}]}).setProtectedHeader({alg:'RS256'}).setIssuer('bridge-demo-client').setAudience(platform).setIssuedAt().setExpirationTime('5m').sign(key);
 const valid=await response(data);assert.equal((await post('/return',{JWT:valid},bridge)).status,200);
 assert.equal((await post('/return',{JWT:valid},'https://foreign.test')).status,403);
 assert.equal((await post('/return',{JWT:await response('forged')},bridge)).status,403);
});

test('demo configuration generator validates isolation and refuses overwrites',async()=>{
 const {mkdtempSync,readFileSync,rmSync,readdirSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 const dir=mkdtempSync(join(tmpdir(),'bridge-demo-test-'));
 const script=fileURLToPath(new URL('../scripts/prepare-hosted-demo.mjs',import.meta.url));
 const run=(...args)=>spawnSync(process.execPath,[script,...args],{cwd:dir,encoding:'utf8'});
 try{
  const db='a1111111-2222-4333-8444-555555555555';
  assert.notEqual(run(platform,platform,db).status,0);assert.deepEqual(readdirSync(dir),[]);
  assert.notEqual(run(platform,bridge,'not-a-uuid').status,0);assert.deepEqual(readdirSync(dir),[]);
  assert.equal(run(platform,bridge,db).status,0);
  const config=JSON.parse(readFileSync(join(dir,'demo-bridge.json'),'utf8'));
  assert.equal(config.vars.DEMO_ONLY,'1');assert.equal(config.vars.RESTRICTED_PILOT,'1');assert.equal(config.vars.DEMO_PLATFORM_ORIGIN,platform);
  assert.equal(config.d1_databases[0].database_id,db);
  const sql=readFileSync(join(dir,'demo-bootstrap.sql'),'utf8');assert.match(sql,/demo-registration/);assert.match(sql,/synthetic-demo/);
  assert.notEqual(run(platform,bridge,db).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
