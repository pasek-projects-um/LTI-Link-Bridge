import { LTI, randomId, urlToken, pseudonym, fingerprint, verifyPlatformJwt, signDeepLink, publicJwk, hmac } from './crypto.ts';
import { buildDestination, allowedDestination, escapeHtml, DEFAULT_PARAMS, validateForwardNames, validateFixedParams, parseFixedParameters, type OutboundName } from './links.ts';
import { isLocalDevelopment, safeExternalUrl, validatedDeepLinkReturn, assertSwitches, browserStateRequired } from './policy.ts';
import { staffAccess, isTeachingAssistant, launchRole, LEARNER, type StaffAccess } from './roles.ts';
import { normalizeBound } from './time-range.ts';
import { runRetention } from './retention.ts';
import { dashboardScript } from './dashboard-script.ts';
import { lookupCanvasSections } from './canvas.ts';
import { canvasDeveloperKey, signedSectionIds, signedUserId } from './canvas-config.ts';
import { platformStorageScript, forwardScript } from './platform-storage.ts';
import { GENERATION_MODES, isGenerationMode, generationModeLabel, type GenerationMode } from './generation-policy.ts';
import { recordVerifiedLaunch, finalizeVerifiedLaunch } from './launch-recording.ts';
import { createLiveSession, getOpenLiveSession, getLatestLiveSession, admittedToSession, admitStudent, closeLiveSession, type LiveSession } from './live-sessions.ts';

interface Env {
  DB: D1Database; HMAC_KEY_V1: string; HMAC_KEY_V2?: string; HMAC_ACTIVE_VERSION?: string; SESSION_SECRET: string;
  TOOL_PRIVATE_JWK?: string; PUBLIC_BASE_URL: string; SESSION_TTL_SECONDS?: string; CANVAS_ALLOWED_ORIGINS?: string;
  DESTINATION_ALLOWLIST?: string; ENABLE_LOCAL_HTTP?: string; CANVAS_API_TOKENS?: string;
  RESTRICTED_PILOT?: string; REQUIRE_BROWSER_STATE?: string; REQUEST_CANVAS_USER_ID?: string;
  DEMO_ONLY?: string; DEMO_PLATFORM_ORIGIN?: string;
  RETENTION_ENABLED?: string; RETENTION_LAUNCH_DAYS?: string; RETENTION_IDENTITY_DAYS?: string; RETENTION_AUDIT_DAYS?: string;
}
type Registration = {id:string;institution:string;issuer:string;client_id:string;deployment_id:string;auth_url:string;jwks_url:string;deep_link_return_origins?:string|null;canvas_api_origin?:string|null};
type Launch = Record<string,any>;
type ActivityLink = Launch & {generation_mode?:GenerationMode;live_code_required?:number};
const courseClaim = LTI + 'context';
const resourceClaim = LTI + 'resource_link';
const deploymentClaim = LTI + 'deployment_id';
const messageClaim = LTI + 'message_type';
const roleClaim = LTI + 'roles';
const deepClaim = 'https://purl.imsglobal.org/spec/lti-dl/claim/deep_linking_settings';
const securityHeaders: Record<string,string> = {
  'X-Content-Type-Options':'nosniff',
  // Origin-only referrers preserve same-origin browser POST Origin headers without disclosing paths, tickets or query data.
  'Referrer-Policy':'strict-origin',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'Cache-Control':'no-store',
};
/**
 * Canvas framing and the Deep Linking form POST must use approved exact origins.
 * Without an institutional allowlist the application fails closed to framing;
 * local simulation alone permits its fixed loopback Canvas origin.
 */
function canvasContentSecurityPolicy(env:Env):string {
  const entries=(env.CANVAS_ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(isLocalDevelopment(env))entries.push('http://localhost:8788');
  const origins=[...new Set(entries.map(raw=>{
    const parsed=new URL(raw);
    const local=isLocalDevelopment(env)&&parsed.protocol==='http:'&&
      ['localhost','127.0.0.1','[::1]'].includes(parsed.hostname);
    if(parsed.protocol!=='https:'&&!local)throw new Error('Invalid Canvas origin protocol');
    if(parsed.username||parsed.password||parsed.pathname!=='/'||parsed.search||parsed.hash)
      throw new Error('Canvas framing entry must be an exact origin');
    return parsed.origin;
  }))];
  const list=origins.join(' ');
  return "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "+
    "form-action 'self'"+(list?' '+list:'')+"; frame-ancestors "+
    (list||"'none'")+"; base-uri 'none'";
}
function response(body:string, status=200, type='text/html; charset=utf-8', headers:Record<string,string>={}) {
  return new Response(body,{status,headers:{...securityHeaders,'Content-Type':type,...headers}});
}
function error(status:number, message:string) { return response(html('Request unsuccessful ('+status+')',`<p role="alert">${escapeHtml(message)}</p>`),status); }
function html(title:string,body:string) {return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:16px system-ui;max-width:1100px;margin:3rem auto;padding:0 1rem;color:#182234}nav{display:flex;flex-wrap:wrap;gap:1rem;margin:1rem 0}input,select,textarea{max-width:100%;box-sizing:border-box}a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid #2451a0;outline-offset:3px}a{color:#2451a0}input,select,button{padding:.55rem;margin:.3rem}.field-help{margin:.1rem .3rem .85rem;color:#45546a;max-width:70ch;font-size:.92rem;line-height:1.45}.field-row{margin:.8rem 0;padding:.6rem;border-left:3px solid #cad3df}textarea{display:block;max-width:100%;width:34rem;padding:.5rem}h2{margin-top:1.7rem}label{font-weight:500}table{border-collapse:collapse;width:100%}main{overflow-wrap:anywhere}pre,code{overflow-wrap:anywhere}table{display:block;overflow-x:auto;max-width:100%}td,th{padding:.6rem;border-bottom:1px solid #ddd;text-align:left}label{display:block;margin:.4rem}section{padding:1rem;background:#f5f7fb;margin:1rem 0;border-radius:.4rem}</style><main><h1>${escapeHtml(title)}</h1>${body}</main></html>`;}
function roleCell(value:unknown):string {
  const role=String(value??'');
  return role?escapeHtml(role.charAt(0).toUpperCase()+role.slice(1).replace(/_/g,' ')):'Not recorded';
}
function timeCell(value:unknown):string {
  const stamp=String(value??'');
  if(!stamp)return '—';
  return '<time datetime="'+escapeHtml(stamp)+'" data-utc="'+escapeHtml(stamp)+'">'+escapeHtml(stamp)+' UTC</time>';
}
async function parseForm(req:Request) { const data=await req.formData(); return Object.fromEntries([...data].map(([k,v])=>[k,String(v)])); }
async function registration(env:Env,issuer:string,clientId:string):Promise<Registration|null> {
  // The deployment ID is authenticated only after JWT verification. At OIDC
  // initiation, permit a shared issuer/client only if all its registrations
  // agree on the platform authentication and signing-key endpoints.
  const matches=await env.DB.prepare('SELECT * FROM deployments WHERE issuer=? AND client_id=? ORDER BY id')
    .bind(issuer,clientId).all<Registration>();
  const registrations=matches.results;
  if(!registrations.length)return null;
  if(registrations.some(reg=>reg.auth_url!==registrations[0].auth_url ||
    reg.jwks_url!==registrations[0].jwks_url))
    throw new Error('Conflicting platform registrations for shared issuer/client');
  return registrations[0];
}
/** The access this verified launch gives, with the course's own setting applied. */
async function admittedAs(env:Env,claims:Launch,deploy:string,course:string):Promise<StaffAccess|null>{
  const access=staffAccess(claims[roleClaim],env.RESTRICTED_PILOT==='1');
  if(access!=='teaching_assistant')return access;
  return (await courseSettings(env,deploy,course)).assistant_access?access:null;
}
type CourseSettings={assistant_access:number;keep_canvas_user_id:number};
async function courseSettings(env:Env,deploy:string,course:string):Promise<CourseSettings>{
  return await env.DB.prepare('SELECT assistant_access,keep_canvas_user_id FROM course_settings WHERE deployment_id=? AND course_id=?')
    .bind(deploy,course).first<CourseSettings>() ?? {assistant_access:0,keep_canvas_user_id:0};
}
// Historical links pin their key version; a new active key only affects newly
// created courses. Existing course links retain their original version.
function activeKeyVersion(env:Env):string {
  const version=env.HMAC_ACTIVE_VERSION || 'v1';
  if(!['v1','v2'].includes(version))throw new Error('Unsupported active HMAC key version');
  return version;
}
function keyForVersion(env:Env,version:string):string {
  if(version==='v1')return env.HMAC_KEY_V1;
  if(version==='v2' && env.HMAC_KEY_V2)return env.HMAC_KEY_V2;
  throw new Error('Required HMAC secret is missing for version '+version);
}
function contextId(claims:Launch):string {const value=claims[courseClaim]?.id; if(typeof value!=='string' || !value) throw new Error('Missing course context');return value;}
function resourceId(claims:Launch):string {const value=claims[resourceClaim]?.id; if(typeof value!=='string' || !value) throw new Error('Missing resource link');return value;}
// One cookie per course, so opening a second course does not sign the first one out.
async function sessionCookieName(course:string,deploy:string):Promise<string>{
  return 'bridge_session_'+(await fingerprint(JSON.stringify([deploy,course]))).slice(0,16);
}
function sessionTtl(env:Env):number {
  const configured=Number(env.SESSION_TTL_SECONDS || '14400');
  return Number.isFinite(configured)?Math.max(300,Math.min(14400,Math.floor(configured))):14400;
}
function readCookie(req:Request,name:string):string|undefined {
  return req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
}
async function sessionCookie(env:Env,user:string,course:string,deploy:string,site:'None'|'Lax'='None'):Promise<string>{
  const ttl=sessionTtl(env);
  const exp=Math.floor(Date.now()/1000)+ttl;
  const data=[user,course,deploy,String(exp)].map(encodeURIComponent).join('|');
  const value=`${encodeURIComponent(data)}.${await hmac(env.SESSION_SECRET,'session',data)}`;
  const insecure=site==='Lax'&&isLocalDevelopment(env);
  return `${await sessionCookieName(course,deploy)}=${value}; HttpOnly; ${insecure?'':'Secure; '}SameSite=${site}; Path=/; Max-Age=${ttl}`;
}
async function readSession(req:Request,env:Env,course:string,deploy:string):Promise<{user:string}|null>{
  try {
  const raw=readCookie(req,await sessionCookieName(course,deploy));
  if(!raw || raw.length>2048)return null;
  const last=raw.lastIndexOf('.');if(last<0)return null;
  const data=decodeURIComponent(raw.slice(0,last));const signature=raw.slice(last+1);
  if(signature!==await hmac(env.SESSION_SECRET,'session',data))return null;
  const [user,signedCourse,signedDeploy,exp]=data.split('|').map(decodeURIComponent);
  if(!user||signedCourse!==course||signedDeploy!==deploy||!/^\d+$/.test(exp)||Number(exp)<Date.now()/1000)return null;
  return {user};
  }catch{return null;}
}
/** Has Canvas confirmed this person as an instructor here within the session time? */
async function recentlyVerified(env:Env,course:string,deploy:string,user:string):Promise<StaffAccess|null>{
  const row=await env.DB.prepare('SELECT last_verified_at,access FROM instructors WHERE deployment_id=? AND course_id=? AND user_id=?').bind(deploy,course,user).first<{last_verified_at:string;access:StaffAccess}>();
  if(!row || Date.parse(row.last_verified_at)<Date.now()-sessionTtl(env)*1000)return null;
  // Asked on every request, so turning the setting off takes effect at once.
  if(row.access==='teaching_assistant' && !(await courseSettings(env,deploy,course)).assistant_access)return null;
  return row.access;
}
async function authorize(req:Request,env:Env,course:string,deploy:string):Promise<{user:string;access:StaffAccess}|null> {
  const session=await readSession(req,env,course,deploy);
  if(!session)return null;
  const access=await recentlyVerified(env,course,deploy,session.user);
  return access?{user:session.user,access}:null;
}
function auditEvent(env:Env,deploy:string,course:string,actor:string,action:string,details:unknown):D1PreparedStatement {
  return env.DB.prepare('INSERT INTO audit_events(id,time,deployment_id,course_id,actor_id,action,details) VALUES(?,?,?,?,?,?,?)')
    .bind(randomId(),new Date().toISOString(),deploy,course,actor,action,JSON.stringify(details));
}
async function makeInstructorTicket(env:Env,user:string,course:string,deploy:string,nextPath:string):Promise<string> {
  if(!nextPath.startsWith('/instructor') || nextPath.startsWith('//'))throw new Error('Invalid continuation path');
  const ticket=urlToken(32),expires=Math.floor(Date.now()/1000)+300;
  await env.DB.prepare('INSERT INTO instructor_tickets(ticket,deployment_id,course_id,user_id,next_path,expires_at) VALUES(?,?,?,?,?,?)')
    .bind(ticket,deploy,course,user,nextPath,expires).run();
  return '/instructor/continue?ticket='+encodeURIComponent(ticket);
}
async function continueInstructor(req:Request,env:Env):Promise<Response> {
  const url=new URL(req.url);
  const interactive=url.searchParams.get('interactive')==='1';
  const ticket=req.method==='POST'?(await parseForm(req)).ticket||'':url.searchParams.get('ticket')||'';
  if(req.method==='POST' && (!interactive||req.headers.get('origin')!==new URL(env.PUBLIC_BASE_URL).origin))return error(403,'Cross-origin session continuation refused');
  const stored=await env.DB.prepare('SELECT * FROM instructor_tickets WHERE ticket=?')
    .bind(ticket).first<{deployment_id:string;course_id:string;user_id:string;next_path:string;expires_at:number;consumed_at:number|null}>();
  const now=Math.floor(Date.now()/1000);
  if(!stored || stored.consumed_at!==null || stored.expires_at<now)return error(403,'Expired or reused instructor continuation');
  if(!stored.next_path.startsWith('/instructor') || stored.next_path.startsWith('//'))return error(403,'Invalid continuation');
  if(interactive&&req.method==='GET')return response(html('Continue to instructor tools','<p>Confirm this session in a full window. This allows your browser to establish a first-party session.</p><form method="post" action="/instructor/continue?interactive=1"><input type="hidden" name="ticket" value="'+escapeHtml(ticket)+'"><button>Continue to instructor tools</button></form>'));
  const changed=await env.DB.prepare('UPDATE instructor_tickets SET consumed_at=? WHERE ticket=? AND consumed_at IS NULL AND expires_at>=?')
    .bind(now,ticket,now).run();
  if(changed.meta.changes!==1)return error(403,'Instructor continuation already used');
  const cookie=await sessionCookie(env,stored.user_id,stored.course_id,stored.deployment_id,'Lax');
  if(interactive)return response(html('Instructor session ready','<p><a href="'+escapeHtml(stored.next_path)+'">Open instructor tools</a></p>'),200,'text/html; charset=utf-8',{'Set-Cookie':cookie});
  return response('',303,'text/plain',{'Set-Cookie':cookie,'Location':stored.next_path});
}
async function login(req:Request,env:Env):Promise<Response>{
  const fields=req.method==='POST'?await parseForm(req):Object.fromEntries(new URL(req.url).searchParams);
  const issuer=fields.iss,clientId=fields.client_id,target=fields.target_link_uri;
  if(!issuer||!clientId||!target)return error(400,'Missing login initiation parameters');
  if(env.DEMO_ONLY==='1' && (env.RESTRICTED_PILOT!=='1'||issuer!==env.DEMO_PLATFORM_ORIGIN||clientId!=='bridge-demo-client'))return error(403,'Demo registrations only');
  const deployment=await registration(env,issuer,clientId);
  if(!deployment)return error(403,'Unregistered platform/client');
  if(env.DEMO_ONLY==='1'&&(deployment.auth_url!==env.DEMO_PLATFORM_ORIGIN+'/authorize'||deployment.jwks_url!==env.DEMO_PLATFORM_ORIGIN+'/jwks'||deployment.deployment_id!=='bridge-demo-deployment'))return error(403,'Invalid demo platform registration');
  let targetUrl:URL;try{targetUrl=new URL(target);}catch{return error(400,'Invalid target URI');}
  if(targetUrl.toString()!==new URL('/lti/launch',env.PUBLIC_BASE_URL).toString())return error(400,'Invalid target URI');
  const state=urlToken();const nonce=urlToken();const now=Math.floor(Date.now()/1000);
  const storageTarget=fields.lti_storage_target||null;
  if(storageTarget&&!/^[A-Za-z0-9_-]{1,100}$/.test(storageTarget))return error(400,'Invalid platform storage target');
  const redirect=safeExternalUrl(deployment.auth_url,env);
  await env.DB.prepare('INSERT INTO oidc_states(state,nonce,deployment_id,created_at,expires_at,storage_target) VALUES(?,?,?,?,?,?)').bind(state,nonce,deployment.id,now,now+600,storageTarget).run();
  redirect.searchParams.set('scope','openid');redirect.searchParams.set('response_type','id_token');redirect.searchParams.set('response_mode','form_post');
  redirect.searchParams.set('prompt','none');redirect.searchParams.set('client_id',deployment.client_id);
  redirect.searchParams.set('redirect_uri',new URL('/lti/launch',env.PUBLIC_BASE_URL).toString());
  redirect.searchParams.set('state',state);redirect.searchParams.set('nonce',nonce);
  if(fields.login_hint)redirect.searchParams.set('login_hint',fields.login_hint);
  if(fields.lti_message_hint)redirect.searchParams.set('lti_message_hint',fields.lti_message_hint);
  const stateCookie={'Set-Cookie':`bridge_oidc_${state}=${await hmac(env.SESSION_SECRET,'browser-state',state)}; HttpOnly; Secure; SameSite=None; Path=/lti/launch; Max-Age=600`};
  // Canvas advertises storage on every web launch, including ones opened in a
  // new tab where no storage frame exists. Set the cookie as well, so that
  // whichever proof this browser can keep is enough.
  if(storageTarget){
    const proof=await hmac(env.SESSION_SECRET,'platform-storage-proof',state);
    return storagePage('put',storageTarget,redirect.origin,state,proof,redirect.toString(),'',stateCookie);
  }
  if(browserStateRequired(env))return response('',302,'text/plain',{'Location':redirect.toString(),...stateCookie});
  return Response.redirect(redirect.toString(),302);
}
function storagePage(mode:'put'|'get',target:string,origin:string,state:string,proof='',redirect='',token='',headers:Record<string,string>={}):Response{
  const attrs=Object.entries({mode,target,origin,key:'bridge:'+state,proof,redirect}).map(([k,v])=>' data-'+k+'="'+escapeHtml(v)+'"').join('');
  const form=mode==='get'?'<form id="storage-form" method="post" action="/lti/launch"><input type="hidden" name="state" value="'+escapeHtml(state)+'"><input type="hidden" name="id_token" value="'+escapeHtml(token)+'"><input type="hidden" name="lti_storage_target" value="'+escapeHtml(target)+'"><input id="storage-proof" type="hidden" name="storage_proof"></form>':'';
  return response(html('Verifying Canvas browser session','<div id="platform-storage"'+attrs+'><p id="storage-status" role="status">Checking secure browser storage…</p>'+form+'<noscript>JavaScript is required for an embedded Canvas launch. Open the activity in a full window.</noscript></div><script src="/static/platform-storage.js" defer></script>'),200,'text/html; charset=utf-8',headers);
}
/** Does this browser hold the cookie that was set when this launch began? */
async function hasStateCookie(req:Request,env:Env,state:string):Promise<boolean>{
  if(!/^[A-Za-z0-9_-]{32}$/.test(state))return false;
  const actual=readCookie(req,'bridge_oidc_'+state);
  return !!actual && actual===await hmac(env.SESSION_SECRET,'browser-state',state);
}
type OidcState={nonce:string;deployment_id:string;expires_at:number;consumed_at:number|null;storage_target:string|null};
async function verifyLaunch(req:Request,env:Env,form:Record<string,string>) {
  const state=form.state,idToken=form.id_token;
  if(!state||!idToken||idToken.length>100000||!/^[A-Za-z0-9_-]{32}$/.test(state))throw new Error('Missing state/token');
  const stored=await env.DB.prepare('SELECT * FROM oidc_states WHERE state=?').bind(state).first<OidcState>();
  if(!stored || stored.consumed_at!==null || stored.expires_at<Math.floor(Date.now()/1000))throw new Error('Expired or reused OIDC state');
  const cookieBound=await hasStateCookie(req,env,state);
  if(!cookieBound){
    if(stored.storage_target){
      if(req.headers.get('origin')!==new URL(env.PUBLIC_BASE_URL).origin || form.lti_storage_target!==stored.storage_target || form.storage_proof!==await hmac(env.SESSION_SECRET,'platform-storage-proof',state))throw new Error('Browser state mismatch');
    }else if(browserStateRequired(env))throw new Error('Browser state mismatch');
  }
  const registration=await env.DB.prepare('SELECT * FROM deployments WHERE id=?').bind(stored.deployment_id).first<Registration>();
  if(!registration)throw new Error('Unknown deployment');
  const claims=await verifyPlatformJwt(idToken,registration,stored.nonce,isLocalDevelopment(env)) as Launch;
  if(typeof claims.sub!=='string'||!claims.sub)throw new Error('Invalid subject');
  const signedTarget=claims[LTI+'target_link_uri'];
  if((env.RESTRICTED_PILOT==='1'||signedTarget!==undefined) && signedTarget!==new URL('/lti/launch',env.PUBLIC_BASE_URL).toString())throw new Error('Signed target mismatch');
  // Multiple LTI deployments can share the same issuer and client ID.
  // Resolve the actual deployment from the *verified* signed claim rather than
  // selecting whichever registration SQLite happened to return at OIDC start.
  const claimedDeployment=claims[deploymentClaim];
  if(typeof claimedDeployment!=='string' || !claimedDeployment)throw new Error('Missing deployment claim');
  const actualRegistration=await env.DB.prepare('SELECT * FROM deployments WHERE issuer=? AND client_id=? AND deployment_id=?')
    .bind(registration.issuer,registration.client_id,claimedDeployment).first<Registration>();
  if(!actualRegistration)throw new Error('Deployment mismatch');
  if(actualRegistration.jwks_url!==registration.jwks_url || actualRegistration.auth_url!==registration.auth_url)
    throw new Error('Inconsistent platform registration for deployment');
  if(env.DEMO_ONLY==='1' && (env.RESTRICTED_PILOT!=='1'||actualRegistration.issuer!==env.DEMO_PLATFORM_ORIGIN||actualRegistration.client_id!=='bridge-demo-client'||actualRegistration.deployment_id!=='bridge-demo-deployment'||claims[courseClaim]?.id!=='demo-course'||!['demo-instructor','demo-student-one','demo-student-two'].includes(claims.sub)))throw new Error('Demo claims only');
  if(claims[LTI+'version']!=='1.3.0')throw new Error('Unsupported LTI version');
  if(!['LtiResourceLinkRequest','LtiDeepLinkingRequest'].includes(claims[messageClaim]))throw new Error('Unsupported LTI message type');
  if(!Array.isArray(claims[roleClaim]) || !claims[roleClaim].every((r:unknown)=>typeof r==='string'))throw new Error('Missing or invalid LTI roles');
  const change=await env.DB.prepare('UPDATE oidc_states SET consumed_at=? WHERE state=? AND consumed_at IS NULL AND expires_at>=?').bind(Math.floor(Date.now()/1000),state,Math.floor(Date.now()/1000)).run();
  if(change.meta.changes!==1)throw new Error('Replayed LTI state');
  return {claims,registration:actualRegistration,token:idToken,usedStorage:!!form.storage_proof};
}
function getLinkId(claims:Launch):string | null {
  const custom=claims[LTI+'custom'];
  return typeof custom?.bridge_link_id==='string' ? custom.bridge_link_id : null;
}
async function refreshCanvasMembership(env:Env,reg:Registration,course:string,user:string):Promise<{source:'canvas'|'fallback'|'unconfigured';sections:string[];error?:string}>{
  if(!reg.canvas_api_origin)return {source:'unconfigured',sections:[]};
  try{
    const sections=await lookupCanvasSections(reg,course,user,env);
    if(sections===null)return {source:'unconfigured',sections:[]};
    // A successful authoritative response replaces only Canvas-managed mappings.
    // Instructor overrides remain untouched, and can coexist with Canvas sections.
    const at=new Date().toISOString();
    const statements=[
      env.DB.prepare("DELETE FROM section_memberships WHERE deployment_id=? AND course_id=? AND user_id=? AND source='canvas'").bind(reg.id,course,user),
      ...sections.map(id=>env.DB.prepare("INSERT OR IGNORE INTO section_memberships(deployment_id,course_id,user_id,section_id,source) VALUES(?,?,?,?,'canvas')").bind(reg.id,course,user,id))
    ];
    await env.DB.batch(statements);
    return {source:'canvas',sections};
  }catch{
    // Never expose bearer tokens, URLs or API response bodies to students.
    return {source:'fallback',sections:[],error:'Canvas section lookup unavailable'};
  }
}
/**
 * A code request uses a random, one-use database-backed continuation ticket.
 * It is tied to the verified Canvas launch; the browser never supplies the
 * Canvas user identity, session identifier, or activity binding itself.
 */
async function liveCodePrompt(
  env:Env,deploy:string,course:string,link:ActivityLink,user:string,
  userCode:string,resource:string,session:LiveSession
):Promise<Response>{
  const ticket=urlToken(32),expires=Math.floor(Date.now()/1000)+600;
  await env.DB.prepare(`INSERT INTO live_code_challenges
    (ticket,deployment_id,course_id,link_id,resource_link_id,user_id,user_code,
     session_id,expires_at) VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(ticket,deploy,course,link.id,resource,user,userCode,session.id,expires).run();
  const action='/lti/live-code';
  return response(html('Join live class session',
    '<p>Your instructor has opened a live class session for this activity. Enter the in-class code shown by your instructor to join it.</p><p>After your code is accepted, return to Canvas and click the activity again to open it.</p>'+
    '<p>Session: '+escapeHtml(session.label)+'</p>'+
    '<form method="post" action="'+action+'">'+
    '<input type="hidden" name="ticket" value="'+escapeHtml(ticket)+'">'+
    '<label>In-class code <input name="code" autocomplete="one-time-code" required maxlength="32"></label>'+
    '<button>Check code</button></form>'));
}

/**
 * Verify a student's entry code and resume the original LTI request via
 * a short-lived one-time ticket. Revalidation of the original JWT is not
 * possible from this page; the ticket is derived only from a verified launch.
 */
async function submitLiveCode(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url),origin=req.headers.get('origin');
  if(origin&&origin!==url.origin)return error(403,'Cross-site live-session submission refused');
  const form=await parseForm(req),ticket=form.ticket||'';
  if(!/^[A-Za-z0-9_-]{30,100}$/.test(ticket))return error(403,'Invalid live-session ticket');
  const challenge=await env.DB.prepare('SELECT * FROM live_code_challenges WHERE ticket=?')
    .bind(ticket).first<{ticket:string;deployment_id:string;course_id:string;link_id:string;
      resource_link_id:string;user_id:string;user_code:string;session_id:string;
      expires_at:number;consumed_at:number|null}>();
  if(!challenge||challenge.consumed_at!==null||challenge.expires_at<Math.floor(Date.now()/1000))
    return error(403,'Expired or previously used live-session ticket');
  const result=await admitStudent(env.DB,env.SESSION_SECRET,{
    sessionId:challenge.session_id,deployment:challenge.deployment_id,
    course:challenge.course_id,link:challenge.link_id,
    canvasUserId:challenge.user_id,userCode:challenge.user_code,code:form.code||''
  });
  if(result.status==='incorrect')return error(403,'That class code was not accepted. Return to Canvas, open this activity again, and check the code with your instructor.');
  if(result.status==='rate_limited')return error(429,'Too many incorrect code attempts for this session. Wait before trying again, then reopen the activity from Canvas.');
  if(result.status==='closed')return error(409,'The instructor has closed this live session. Ask your instructor whether another session will be opened.');
  const used=await env.DB.prepare(`UPDATE live_code_challenges SET consumed_at=?
    WHERE ticket=? AND consumed_at IS NULL AND expires_at>=?`)
    .bind(Math.floor(Date.now()/1000),ticket,Math.floor(Date.now()/1000)).run();
  if(used.meta.changes!==1)return error(409,'Ticket already used. Launch again from Canvas.');
  // A fresh Canvas launch supplies the authenticated identity, records a
  // separate click, and enforces the configured generation policy.
  return response(html('Live admission confirmed',
    '<p>Code accepted. You are admitted to this live class session.</p>'+
    '<p>Return to the activity in Canvas and open it again. You will not need to enter the code again for this session.</p>'));
}

/**
 * Instructors configure live cohorts here; dates remain solely in Canvas.
 * An active cohort accepts new students; a closed cohort cannot.
 */
async function manageLiveSessions(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url);
  const form=req.method==='POST'?await parseForm(req):Object.fromEntries(url.searchParams);
  const course=form.course||'',deploy=form.deployment||'';
  const teacher=await authorize(req,env,course,deploy);
  if(!teacher)return error(403,'Verified instructor session required');
  const csrf=await hmac(env.SESSION_SECRET,'live-sessions',deploy,course,teacher.user);
  let revealCode='';
  if(req.method==='POST'){
    const origin=req.headers.get('origin');
    if(origin&&origin!==url.origin)return error(403,'Cross-site class session request refused');
    if(form.csrf!==csrf)return error(403,'Invalid live-session form token');
    const link=await env.DB.prepare(`SELECT id,title,live_code_required FROM links
      WHERE id=? AND course_id=? AND deployment_id=?`)
      .bind(form.link_id||'',course,deploy)
      .first<{id:string;title:string;live_code_required:number}>();
    if(!link||!link.live_code_required)return error(400,'Choose a code-required activity in this course');
    if(form.action==='start'){
      const label=(form.label||'Live class').trim();
      if(!label||label.length>120)return error(400,'Live-session name must be 1–120 characters');
      try{
        const created=await createLiveSession(env.DB,env.SESSION_SECRET,{
          deployment:deploy,course,link:link.id,label,instructor:teacher.user,
          code:form.code||undefined
        });
        revealCode=created.code;
      }catch(e){return error(409,e instanceof Error?e.message:'Could not start live session');}
    }else if(form.action==='close'){
      const resume=form.allow_resume==='on';
      const closed=await closeLiveSession(env.DB,form.session_id||'',deploy,course,link.id,resume);
      if(!closed)return error(409,'Live session already closed or not found');
    }else return error(400,'Unknown live-session action');
    await env.DB.prepare(`INSERT INTO audit_events
      (id,time,deployment_id,course_id,actor_id,action,details)
      VALUES(?,?,?,?,?,?,?)`)
      .bind(randomId(),new Date().toISOString(),deploy,course,teacher.user,
        'live_session_'+form.action,JSON.stringify({link:link.id,session:form.session_id||null})).run();
  }
  const activities=await env.DB.prepare(`SELECT id,title FROM links
    WHERE deployment_id=? AND course_id=? AND live_code_required=1 ORDER BY title`)
    .bind(deploy,course).all<{id:string;title:string}>();
  const sessions=await env.DB.prepare(`SELECT s.id,s.label,s.link_id,s.state,
    s.allow_admitted_resume,s.created_at,s.closed_at,l.title,
    (SELECT COUNT(*) FROM live_admissions a WHERE a.session_id=s.id) AS admitted,
    (SELECT COUNT(*) FROM live_code_attempts a WHERE a.session_id=s.id AND a.result='incorrect') AS incorrect
    FROM live_sessions s JOIN links l ON l.id=s.link_id
    WHERE s.deployment_id=? AND s.course_id=?
    ORDER BY s.created_at DESC LIMIT 100`)
    .bind(deploy,course).all<Record<string,unknown>>();
  const base='course='+encodeURIComponent(course)+'&deployment='+encodeURIComponent(deploy);
  const choices=activities.results.map(a=>'<option value="'+escapeHtml(a.id)+'">'+escapeHtml(a.title)+'</option>').join('');
  const sessionRows=sessions.results.map(s=>'<tr><td>'+escapeHtml(s.title)+'</td><td>'+escapeHtml(s.label)+
    '</td><td>'+escapeHtml(s.state)+'</td><td>'+escapeHtml(s.admitted)+'</td><td>'+
    escapeHtml(s.incorrect)+'</td><td>'+timeCell(s.created_at)+'</td><td>'+
    (s.state==='open'?'<form method="post"><input type="hidden" name="course" value="'+escapeHtml(course)+
      '"><input type="hidden" name="deployment" value="'+escapeHtml(deploy)+
      '"><input type="hidden" name="csrf" value="'+csrf+
      '"><input type="hidden" name="link_id" value="'+escapeHtml(s.link_id)+
      '"><input type="hidden" name="session_id" value="'+escapeHtml(s.id)+
      '"><label><input type="checkbox" name="allow_resume" checked> Let previously admitted students return after closing</label>'+
      '<button name="action" value="close">Close session to new students</button></form>':
      (s.allow_admitted_resume?'Resumption allowed':'Fully closed'))+'</td></tr>').join('');
  const codeMessage=revealCode?
    '<section><h2>Class code — display now</h2><p><strong>'+escapeHtml(revealCode)+
    '</strong></p><p>This code is shown only now. It is not stored in plaintext.</p></section>':'';
  const body='<nav><a href="/instructor?'+base+'">Dashboard</a></nav>'+
    codeMessage+'<h2>Start an in-class session</h2>'+
    '<p>Use a live session when students should join the same activity room during class. First choose an activity configured to require a class code, then start a session and show its code to students.</p><p>Students open the activity from Canvas, enter the code, then return to Canvas and open it again. The bridge remembers admission to that session. Canvas still controls assignment access, publishing, and dates; a shared code does not verify physical attendance.</p>'+
    '<form method="post"><input type="hidden" name="course" value="'+escapeHtml(course)+
    '"><input type="hidden" name="deployment" value="'+escapeHtml(deploy)+
    '"><input type="hidden" name="csrf" value="'+csrf+
    '"><label>Activity <select name="link_id">'+choices+
    '</select></label><label>Session name <input name="label" maxlength="120" value="Live class" required></label>'+
    '<label>Optional fixed code <input name="code" maxlength="16" placeholder="Generated automatically"></label>'+
    '<p class="field-help">Leave the optional fixed code blank to generate a random code. The code is displayed only once after the session starts; save it or display it immediately.</p><button name="action" value="start">Start session and show code</button></form>'+
    '<h2>Recent sessions</h2><table><tr><th>Activity</th><th>Session</th><th>Status</th><th>Admitted</th>'+
    '<th>Incorrect codes</th><th>Started (UTC)</th><th>Controls</th></tr>'+sessionRows+'</table>';
  return response(html('Live class sessions',body));
}

/** Refuse a verified launch: a plain message, plus a reference the maintainer can find in the log. */
function refuseLaunch(status:number,reason:string,message:string):Response {
  const reference=randomId();
  console.warn(JSON.stringify({event:'lti_refusal',reference,reason,status}));
  return response(html('This activity could not be opened',`<p role="alert">${escapeHtml(message)}</p><p>If you need help, give this reference to the tool maintainer: <code>${reference}</code></p>`),status,'text/html; charset=utf-8',{'X-Bridge-Reference':reference});
}
/** Send the student on. See forwardScript for why a storage launch can't use a 303. */
function openDestination(target:string,usedStorage:boolean):Response {
  if(!usedStorage)return response('',303,'text/plain',{'Location':target});
  return response(html('Opening your activity','<p><a id="forward-link" href="'+escapeHtml(target)+'">Open the activity</a></p><script src="/static/forward.js" defer></script>'));
}
async function handleResource(env:Env,claims:Launch,reg:Registration,token:string,usedStorage:boolean):Promise<Response>{
  const course=contextId(claims),resource=resourceId(claims),user=String(claims.sub);
  const staff=await admittedAs(env,claims,reg.id,course);
  if(env.RESTRICTED_PILOT==='1' && !staff && (!claims[roleClaim].includes(LEARNER) || isTeachingAssistant(claims[roleClaim])))
    return refuseLaunch(403,'pilot_role','This test is open to the course’s students and instructors only.');
  const configured=getLinkId(claims);
  const findBinding=()=>env.DB.prepare('SELECT link_id FROM link_resources WHERE deployment_id=? AND course_id=? AND resource_link_id=?').bind(reg.id,course,resource).first<{link_id:string}>();
  let bound=await findBinding();
  const link=configured
    ? await env.DB.prepare('SELECT * FROM links WHERE id=? AND course_id=? AND deployment_id=?').bind(configured,course,reg.id).first<ActivityLink>()
    : await env.DB.prepare('SELECT links.* FROM links JOIN link_resources r ON r.link_id=links.id WHERE r.deployment_id=? AND r.course_id=? AND r.resource_link_id=?').bind(reg.id,course,resource).first<ActivityLink>();
  if(!link){
    // Canvas keeps the original activity ID when a course is copied.
    const elsewhere=configured && await env.DB.prepare('SELECT 1 FROM links WHERE id=? AND deployment_id=?').bind(configured,reg.id).first();
    if(elsewhere)return refuseLaunch(403,'link_from_another_course',staff
      ?'This activity was copied from another course, and activities belong to the course they were created in. Edit this Canvas item, choose LTI Link Bridge again and create the activity for this course.'
      :'This activity was copied from another course and has not been set up for this one yet. Please tell your instructor.');
    return refuseLaunch(403,'unknown_link','This Canvas item is not connected to an activity. Please tell your instructor.');
  }
  // Canvas keeps an assignment's placement ID when an instructor picks a
  // different activity for it. The first instructor visit confirms the change;
  // a student's launch never moves a placement.
  if(bound && bound.link_id!==link.id){
    if(!staff)return refuseLaunch(403,'placement_changed','Your instructor changed this activity in Canvas. Ask them to open it once themselves, which confirms the change, and then try again.');
    await env.DB.batch([
      env.DB.prepare('UPDATE link_resources SET link_id=? WHERE deployment_id=? AND course_id=? AND resource_link_id=?').bind(link.id,reg.id,course,resource),
      auditEvent(env,reg.id,course,user,'placement_changed',{resource,from:bound.link_id,to:link.id})
    ]);
  }
  if(!bound){
    await env.DB.prepare('INSERT OR IGNORE INTO link_resources(deployment_id,course_id,resource_link_id,link_id) VALUES(?,?,?,?)').bind(reg.id,course,resource,link.id).run();
    // Two simultaneous first launches must never authorize conflicting link IDs.
    bound=await findBinding();
    if(bound?.link_id!==link.id)return refuseLaunch(403,'placement_conflict','This Canvas item is connected to a different activity. Please tell your instructor.');
  }
  if(!allowedDestination(link.destination,env.DESTINATION_ALLOWLIST||'',isLocalDevelopment(env)))return refuseLaunch(403,'destination_not_approved','The website for this activity is not on the approved list. Please tell your instructor.');
  if(!isLocalDevelopment(env) && new URL(link.destination).protocol!=='https:')return refuseLaunch(403,'destination_not_https','The website for this activity does not use a secure address. Please tell your instructor.');
  const version=String(link.key_version||'v1');const secret=keyForVersion(env,version);
  const base=[reg.institution,reg.issuer,reg.client_id,reg.deployment_id];
  const courseCode=await pseudonym(secret,'C',version,...base,course);
  const userParts=link.user_scope==='global'?[user]:link.user_scope==='activity'?[course,link.id,user]:[course,user];
  const userCode=await pseudonym(secret,'U',version,...base,link.user_scope,...userParts);
  const participationCode=link.forward_participation
    ?await pseudonym(secret,'P',version,...base,course,link.id,user):undefined;
  if(env.RESTRICTED_PILOT==='1' && (link.user_scope==='global'||link.live_code_required||link.generation_mode==='once_per_student'||Object.keys(JSON.parse(link.fixed_params_json||'{}')).length))return refuseLaunch(403,'pilot_settings','This activity uses settings that are turned off in the current test. Please tell your instructor.');
  if(link.forward_section || link.section_required){
    const sections=signedSectionIds(claims[LTI+'custom']?.bridge_section_ids);
    if(sections!==null){
      await env.DB.batch([
        env.DB.prepare("DELETE FROM section_memberships WHERE deployment_id=? AND course_id=? AND user_id=? AND source='canvas'").bind(reg.id,course,user),
        ...sections.map(id=>env.DB.prepare("INSERT OR IGNORE INTO section_memberships(deployment_id,course_id,user_id,section_id,source) VALUES(?,?,?,?,'canvas')").bind(reg.id,course,user,id))
      ]);
    }else if(env.RESTRICTED_PILOT!=='1')await refreshCanvasMembership(env,reg,course,user);
    else await env.DB.prepare("DELETE FROM section_memberships WHERE deployment_id=? AND course_id=? AND user_id=? AND source='canvas'").bind(reg.id,course,user).run();
  }
  const membership=await env.DB.prepare("SELECT section_id FROM section_memberships WHERE deployment_id=? AND course_id=? AND user_id=? ORDER BY CASE source WHEN 'instructor' THEN 0 ELSE 1 END, section_id LIMIT 1").bind(reg.id,course,user).first<{section_id:string}>();
  const sectionCode=membership?await pseudonym(secret,'S',version,...base,membership.section_id):null;
  if(link.section_required && !sectionCode)return refuseLaunch(409,'section_unresolved','Your course section could not be determined, and this activity needs it. Please tell your instructor.');
  // Resolved sections remain in protected launch records even when forwarding is off.
  const eventId=randomId(),at=new Date().toISOString(),origin=new URL(link.destination).origin;
  let liveSessionId:string|undefined;
  if(link.live_code_required){
    const active=await getOpenLiveSession(env.DB,reg.id,course,link.id);
    if(active){
      // Students previously admitted to this session can reenter without
      // retyping the code; new students must enter the displayed code.
      if(await admittedToSession(env.DB,active.id,user)){
        liveSessionId=active.id;
      }else{
        return liveCodePrompt(env,reg.id,course,link,user,userCode,resource,active);
      }
    }else{
      const latest=await getLatestLiveSession(env.DB,reg.id,course,link.id);
      // Never silently redirect someone into an older closed class cohort
      // after the instructor has ended the latest session.
      if(!latest)return error(409,'This activity needs a live class session, but your instructor has not started one yet. Try again after the session begins.');
      if(!latest.allow_admitted_resume || !await admittedToSession(env.DB,latest.id,user)){
        return error(409,'The latest class session is closed and cannot accept this launch. Ask your instructor whether a new session will be opened.');
      }
      liveSessionId=latest.id;
    }
  }
  const generationMode=isGenerationMode(link.generation_mode)?link.generation_mode:'new_each_time';
  const existingGeneration=generationMode==='new_each_time'?null:await env.DB.prepare(
    'SELECT generation_id FROM link_generations WHERE deployment_id=? AND course_id=? AND link_id=? AND resource_link_id=? AND user_id=? AND generation_id LIKE ? LIMIT 1'
  ).bind(reg.id,course,link.id,resource,user,'stable-%').first<{generation_id:string}>();
  const generationId=existingGeneration?.generation_id || (generationMode==='new_each_time'?'gen-':'stable-')+randomId();
  const launchDetails = {
    deploymentId: reg.id,
    institution: reg.institution,
    courseId: course,
    canvasUserId: user,
    canvasNumericId: env.REQUEST_CANVAS_USER_ID==='1'?signedUserId(claims[LTI+'custom']?.bridge_canvas_user_id):null,
    fullName: env.RESTRICTED_PILOT!=='1' && typeof claims.name==='string'?claims.name:null,
    email: env.RESTRICTED_PILOT!=='1' && typeof claims.email==='string'?claims.email:null,
    linkId: link.id,
    userScope: String(link.user_scope),
    keyVersion: version,
    courseCode,
    userCode,
    sectionCode,
    resourceLinkId: resource,
    destinationOrigin: origin,
    tokenFingerprint: await fingerprint(token),
    launchId: eventId,
    generationId,
    generationMode,
    liveSessionId: liveSessionId||null,
    launchRole: launchRole(claims[roleClaim]),
    participationCode: participationCode??null,
    occurredAt: at
  };

  let recorded;
  try {
    recorded=await recordVerifiedLaunch(env.DB,launchDetails);
  }catch(err){
    return launchFailure('launch_record',err,503);
  }
  if(recorded.status==='already_used'){
    return error(409,'You have already used your one allowed launch for this Canvas activity. This link is configured for one successful visit per student; contact your instructor if you need another attempt.');
  }
  if(recorded.status==='duplicate_launch'){
    return error(409,'This launch has already been processed. Launch again from Canvas.');
  }

  const target=buildDestination(link.destination,{
    user:link.forward_user?userCode:undefined,
    course:link.forward_course?courseCode:undefined,
    section:link.forward_section?sectionCode||undefined:undefined,
    link:link.forward_link?link.id:undefined,
    launch:link.forward_launch?eventId:undefined,
    generation:recorded.generationId,
    live_session:liveSessionId,
    participation:participationCode
  },JSON.parse(String(link.parameter_names_json||'{}')),
     JSON.parse(String(link.fixed_params_json||'{}')));
  try {
    if(!await finalizeVerifiedLaunch(env.DB,eventId,target))throw new Error('Launch not finalized');
  }catch(err){
    return launchFailure('launch_evidence',err,503);
  }
  return openDestination(target,usedStorage);
}
/**
 * Canvas shows the link builder in a dialog and listens for the answer from that
 * same frame, so the whole exchange stays there: this page, the save, and the
 * signed form back to Canvas. The builder needs no cookie. Its one-use challenge
 * is a 256-bit secret issued only to this verified instructor.
 */
async function handleDeepLink(env:Env,claims:Launch,reg:Registration):Promise<Response>{
  const course=contextId(claims),user=String(claims.sub),settings=claims[deepClaim];
  const access=await admittedAs(env,claims,reg.id,course);
  if(!access)return error(403,'Instructor role required');
  if(!settings || typeof settings.deep_link_return_url!=='string')return error(400,'Missing deep linking settings');
  try{validatedDeepLinkReturn(settings.deep_link_return_url,reg,env);}catch{return error(403,'Platform Deep Linking return URL is not registered');}
  await confirmInstructor(env,reg.id,course,user,access);
  const challenge=urlToken(32);
  await env.DB.prepare('INSERT INTO deep_link_contexts(challenge,deployment_id,course_id,user_id,return_url,return_data,expires_at) VALUES(?,?,?,?,?,?,?)')
    .bind(challenge,reg.id,course,user,settings.deep_link_return_url,typeof settings.data==='string'?settings.data:'',Math.floor(Date.now()/1000)+Math.min(3600,sessionTtl(env))).run();
  return builderPage(env,{course,deployment:reg.id,deep_challenge:challenge},'');
}
async function confirmInstructor(env:Env,deploy:string,course:string,user:string,access:StaffAccess):Promise<void>{
  await env.DB.prepare('INSERT INTO instructors(deployment_id,course_id,user_id,last_verified_at,access) VALUES(?,?,?,?,?) ON CONFLICT(deployment_id,course_id,user_id) DO UPDATE SET last_verified_at=excluded.last_verified_at,access=excluded.access')
    .bind(deploy,course,user,new Date().toISOString(),access).run();
}
function launchFailure(stage:string,err:unknown,status:number):Response {
  const reference=randomId();
  // Never log raw error text, JWTs, URLs, subjects, cookies or claims.
  const messages:Record<string,string>={
    'Missing state/token':'missing_state_or_token','Expired or reused OIDC state':'expired_or_replayed_state',
    'Unknown deployment':'unknown_deployment','Deployment mismatch':'deployment_mismatch','Nonce mismatch':'nonce_mismatch',
    'Browser state mismatch':'browser_state_missing_or_invalid','Signed target mismatch':'target_mismatch',
    'Invalid subject':'invalid_subject','Launch not finalized':'launch_not_finalized','Invalid azp':'invalid_audience','Invalid issued-at':'invalid_issued_at'
  };
  const known=err instanceof Error?(err.message.startsWith('Configuration switch')?'invalid_configuration_switch':messages[err.message]):undefined;
  const code=err && typeof err==='object' && 'code' in err ? String(err.code):'';
  const safeJose=['ERR_JWT_EXPIRED','ERR_JWT_CLAIM_VALIDATION_FAILED','ERR_JWS_SIGNATURE_VERIFICATION_FAILED','ERR_JWKS_NO_MATCHING_KEY','ERR_JWKS_TIMEOUT'];
  console.warn(JSON.stringify({event:'lti_failure',reference,stage,reason:known||(safeJose.includes(code)?code:'unclassified'),status}));
  return response(html('Canvas launch unsuccessful','<p>Return to Canvas and reopen the activity. If this persists, contact the tool maintainer with reference <code>'+reference+'</code>.</p>'),status,'text/html; charset=utf-8',{'X-Bridge-Reference':reference});
}
async function launch(req:Request,env:Env):Promise<Response>{
  let parsed;
  try{
    const form=await parseForm(req);
    if(!form.storage_proof && form.lti_storage_target && /^[A-Za-z0-9_-]{32}$/.test(form.state||'') && form.id_token && form.id_token.length<=100000 && !await hasStateCookie(req,env,form.state)){
      const state=await env.DB.prepare('SELECT * FROM oidc_states WHERE state=?').bind(form.state).first<OidcState>();
      if(state?.storage_target===form.lti_storage_target && state.consumed_at===null && state.expires_at>=Math.floor(Date.now()/1000)){
        const reg=await env.DB.prepare('SELECT * FROM deployments WHERE id=?').bind(state.deployment_id).first<Registration>();
        if(!reg)throw Error('Unknown deployment');
        return storagePage('get',state.storage_target,safeExternalUrl(reg.auth_url,env).origin,form.state,'','',form.id_token);
      }
      throw Error('Browser state mismatch');
    }
    parsed=await verifyLaunch(req,env,form);
  }catch(err){return launchFailure('verification',err,403);}
  const {claims,registration:reg,token,usedStorage}=parsed;
  try {
    if(claims[messageClaim]==='LtiDeepLinkingRequest')return await handleDeepLink(env,claims,reg);
    const courseId=contextId(claims),person=String(claims.sub);
    const access=await admittedAs(env,claims,reg.id,courseId);
    if(access)await confirmInstructor(env,reg.id,courseId,person,access);
    // Canvas no longer gives this person a teaching role here, so any session
    // still open in their browser ends now instead of running out its time.
    else await env.DB.prepare('DELETE FROM instructors WHERE deployment_id=? AND course_id=? AND user_id=?').bind(reg.id,courseId,person).run();
    if(claims[messageClaim]==='LtiResourceLinkRequest'){
      const resource=resourceId(claims),course=contextId(claims);
      const binding=await env.DB.prepare('SELECT link_id FROM link_resources WHERE deployment_id=? AND course_id=? AND resource_link_id=?')
        .bind(reg.id,course,resource).first();
      if(getLinkId(claims)||binding)return await handleResource(env,claims,reg,token,usedStorage);
    }
    if(!access)return error(403,isTeachingAssistant(claims[roleClaim])
      ?'Teaching assistants can open this page only after the course instructor allows it under Course settings.':'No configured student resource link');
    const course=contextId(claims);const cookie=await sessionCookie(env,String(claims.sub),course,reg.id);
    const nextPath=`/instructor?course=${encodeURIComponent(course)}&deployment=${encodeURIComponent(reg.id)}`;
    const resume=await makeInstructorTicket(env,String(claims.sub),course,reg.id,nextPath)+(usedStorage?'&interactive=1':'');
    return response(html('Instructor dashboard',`<p>Open the dashboard in a new tab to avoid Canvas iframe cookie restrictions.</p><a href="${escapeHtml(resume)}" target="_blank" rel="noopener">Open course dashboard</a>`),200,'text/html; charset=utf-8',{'Set-Cookie':cookie});
  }catch(err){return launchFailure('resource_or_deep_link',err,500);}
}
const TIME_HELP='Enter dates as 2026-01-31, or as 2026-01-31T14:30Z for a time in UTC.';
function timeRange(url:URL):{since:string;until:string}|null {
  const since=normalizeBound(url.searchParams.get('since')||'','since'),until=normalizeBound(url.searchParams.get('until')||'','until');
  return since===null||until===null?null:{since,until};
}
async function dashboard(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url),course=url.searchParams.get('course')||'',deploy=url.searchParams.get('deployment')||'';
  const session=await authorize(req,env,course,deploy);if(!session)return error(403,'Verified instructor session required');
  const filterLink=url.searchParams.get('link')||'',filterUser=url.searchParams.get('user')||'';
  const range=timeRange(url);if(!range)return error(400,TIME_HELP);
  const {since,until}=range;
  const page=Math.max(1,Math.min(100000,Number(url.searchParams.get('page')||1)||1));
  const where=['l.deployment_id=?','l.course_id=?'];const values:unknown[]=[deploy,course];
  if(filterLink){where.push('l.link_id=?');values.push(filterLink);}
  if(filterUser){where.push('l.user_code=?');values.push(filterUser);}
  if(since){where.push('l.event_time>=?');values.push(since);}
  if(until){where.push('l.event_time<=?');values.push(until);}
  // A launch whose redirect was never sent stays in the CSV as pending, but is
  // not a visit. Staff and Student View launches are shown, not counted as students.
  const clause=[...where,"l.redirect_status='issued'"].join(' AND ');
  const student="CASE WHEN COALESCE(l.launch_role,'learner')='learner' THEN l.user_code END";
  const counts=await env.DB.prepare(`SELECT COUNT(*) AS total,COUNT(DISTINCT ${student}) AS students,COUNT(DISTINCT link_id) AS links,COUNT(DISTINCT generation_id) AS generations,MIN(event_time) AS first_launch,MAX(event_time) AS last_launch, SUM(CASE WHEN EXISTS (SELECT 1 FROM arrival_events ae WHERE ae.launch_id=l.id AND ae.event_type='opened') THEN 1 ELSE 0 END) AS confirmed_arrivals FROM launches l WHERE ${clause}`).bind(...values).first<Record<string,unknown>>();
  const rows=await env.DB.prepare(`SELECT l.id,l.event_time,l.user_code,l.launch_role,l.link_id,l.generation_id,l.live_session_id,links.title,l.section_code,l.redirect_status,(SELECT MIN(ae.received_at) FROM arrival_events ae WHERE ae.launch_id=l.id AND ae.event_type='opened') AS destination_opened_at FROM launches l JOIN links ON links.id=l.link_id WHERE ${clause} ORDER BY l.event_time DESC LIMIT 100 OFFSET ?`).bind(...values,(page-1)*100).all<Record<string,unknown>>();
  // Click attempts include refused repeat visits; successful launches do not.
  // Apply the same activity, student and time filters to both histories.
  const attemptWhere=where.map(condition=>condition.replace('l.event_time','a.attempted_at').replace(/\bl\./g,'a.')).join(' AND ');
  const attemptCounts=await env.DB.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN a.outcome='blocked_single_use' THEN 1 ELSE 0 END) AS blocked
    FROM launch_attempts a WHERE ${attemptWhere}`).bind(...values).first<{total:number;blocked:number}>();
  const attemptRows=await env.DB.prepare(`SELECT a.attempted_at,a.user_code,a.launch_role,a.outcome,a.generation_id,a.live_session_id,
    links.title FROM launch_attempts a JOIN links ON links.id=a.link_id
    WHERE ${attemptWhere} ORDER BY a.attempted_at DESC LIMIT 100 OFFSET ?`)
    .bind(...values,(page-1)*100).all<{attempted_at:string;user_code:string;launch_role:string|null;outcome:string;generation_id:string|null;live_session_id:string|null;title:string}>();
  const links=await env.DB.prepare('SELECT id,title FROM links WHERE deployment_id=? AND course_id=? ORDER BY created_at DESC').bind(deploy,course).all<{id:string;title:string}>();
  const byDay=await env.DB.prepare('SELECT substr(l.event_time,1,10) AS day,COUNT(*) AS total FROM launches l WHERE '+clause+' GROUP BY substr(l.event_time,1,10) ORDER BY day DESC LIMIT 30').bind(...values).all<{day:string;total:number}>();
  const byActivity=await env.DB.prepare('SELECT l.link_id,links.title,COUNT(*) AS total,COUNT(DISTINCT '+student+') AS students,COUNT(DISTINCT l.generation_id) AS generations FROM launches l JOIN links ON links.id=l.link_id WHERE '+clause+' GROUP BY l.link_id,links.title ORDER BY total DESC,links.title LIMIT 100').bind(...values).all<{link_id:string;title:string;total:number;students:number;generations:number}>();
  const byStudent=await env.DB.prepare('SELECT l.user_code,COUNT(*) AS total,COUNT(DISTINCT l.link_id) AS activities,COUNT(DISTINCT l.generation_id) AS generations,MIN(l.event_time) AS first_launch,MAX(l.event_time) AS last_launch FROM launches l WHERE '+clause+' AND COALESCE(l.launch_role,\'learner\')=\'learner\' GROUP BY l.user_code ORDER BY total DESC,l.user_code LIMIT 100').bind(...values).all<{user_code:string;total:number;activities:number;generations:number;first_launch:string;last_launch:string}>();

  const base=`course=${encodeURIComponent(course)}&deployment=${encodeURIComponent(deploy)}`;
  const linkOptions=links.results.map(l=>`<option value="${escapeHtml(l.id)}" ${filterLink===l.id?'selected':''}>${escapeHtml(l.title)}</option>`).join('');
  const tbody=rows.results.map(r=>`<tr><td>${timeCell(r.event_time)}</td><td>${escapeHtml(r.title)}</td><td>${escapeHtml(r.user_code)}</td><td>${roleCell(r.launch_role)}</td><td>${escapeHtml(r.generation_id||'legacy')}</td><td>${escapeHtml(r.live_session_id||'—')}</td><td>${escapeHtml(r.section_code||'unresolved')}</td><td>${escapeHtml(r.redirect_status)}</td><td>${r.destination_opened_at?timeCell(r.destination_opened_at):'Not confirmed'}</td></tr>`).join('');
  const attemptHistory=attemptRows.results.map(a=>
    `<tr><td>${timeCell(a.attempted_at)}</td><td>${escapeHtml(a.title)}</td>
    <td>${escapeHtml(a.user_code)}</td><td>${roleCell(a.launch_role)}</td><td>${escapeHtml(a.outcome)}</td>
    <td>${escapeHtml(a.generation_id||'—')}</td><td>${escapeHtml(a.live_session_id||'—')}</td></tr>`).join('');
  const summaryByDay=byDay.results.map(r=>'<tr><td>'+escapeHtml(r.day)+'</td><td>'+escapeHtml(r.total)+'</td></tr>').join('');
  const summaryByActivity=byActivity.results.map(r=>'<tr><td><a href="/instructor?'+base+'&link='+encodeURIComponent(r.link_id)+'">'+escapeHtml(r.title)+'</a></td><td>'+escapeHtml(r.total)+'</td><td>'+escapeHtml(r.students)+'</td><td>'+escapeHtml(r.generations)+'</td></tr>').join('');
  const summaryByStudent=byStudent.results.map(r=>'<tr><td><a href="/instructor?'+base+'&user='+encodeURIComponent(r.user_code)+'">'+escapeHtml(r.user_code)+'</a></td><td>'+escapeHtml(r.total)+'</td><td>'+escapeHtml(r.activities)+'</td><td>'+escapeHtml(r.generations)+'</td><td>'+timeCell(r.last_launch)+'</td></tr>').join('');
  const tables='<section><h2>Launches by day (UTC)</h2><table><tr><th>Day</th><th>Launches</th></tr>'+summaryByDay+'</table></section>'+
    '<section><h2>Activity summary</h2><p>Each launch is a successful redirect issued by the bridge. A generation represents an activity attempt; depending on the reuse policy, several launches can share one generation.</p><table><tr><th>Activity</th><th>Launches</th><th>Unique students</th><th>Generations</th></tr>'+summaryByActivity+'</table></section>'+
    '<section><h2>Student summary</h2><p>Student codes are pseudonyms, not Canvas user IDs. The scope selected when the link was created determines whether codes are shared across activities.</p><table><tr><th>Pseudonymous user</th><th>Launches</th><th>Activities</th><th>Generations</th><th>Last launch (UTC)</th></tr>'+summaryByStudent+'</table><small>Top 100 students by launch count; filter the student code to view the complete history.</small></section>';

  const filter=`<form method="get"><input type="hidden" name="course" value="${escapeHtml(course)}"><input type="hidden" name="deployment" value="${escapeHtml(deploy)}"><label>Activity <select name="link"><option value="">All</option>${linkOptions}</select></label><label>Student code <input name="user" value="${escapeHtml(filterUser)}"></label><label>From (UTC) <input name="since" placeholder="2026-01-31 or 2026-01-31T14:30Z" value="${escapeHtml(since)}"></label><label>Until (UTC, a date includes that whole day) <input name="until" placeholder="2026-01-31" value="${escapeHtml(until)}"></label><button>Filter</button></form>`;
  const exportFilter=(filterLink?'&link='+encodeURIComponent(filterLink):'')+(filterUser?'&user='+encodeURIComponent(filterUser):'')+(since?'&since='+encodeURIComponent(since):'')+(until?'&until='+encodeURIComponent(until):'');
  const exports=`<p><a href="/instructor/export?${base}&type=attempts${exportFilter}">Export Canvas click attempts (CSV)</a> · <a href="/instructor/export?${base}&type=launches${exportFilter}">Export successful redirects (CSV)</a> · <a href="/instructor/export?${base}&type=identities">Export student identity mapping (CSV — sensitive records)</a></p>`;
  const next=new URL(url);next.searchParams.set('page',String(page+1));
  const pilot=env.RESTRICTED_PILOT==='1';
  return response(html('LTI Link Bridge · Course dashboard',`<p>This dashboard reports launches of external activities that students accessed through verified Canvas links. Visits by instructors and by Canvas’s Student View are listed, but are not counted as students.</p><nav><a href="/instructor/create?${base}">Create activity link</a> ${pilot?'':`<a href="/instructor/live?${base}">Live class sessions</a> `}<a href="/instructor/sections?${base}">Manage student sections</a>${session.access==='instructor'?` <a href="/instructor/settings?${base}">Course settings</a>`:''}${pilot?'':` <a href="/instructor/arrival?${base}">Destination arrival reporting</a>`}</nav><section><b>${attemptCounts?.total||0}</b> verified click attempts · <b>${attemptCounts?.blocked||0}</b> blocked repeat attempts · <b>${counts?.total||0}</b> launches · <b>${counts?.confirmed_arrivals||0}</b> reported arrivals · <b>${counts?.students||0}</b> students · <b>${counts?.links||0}</b> activities · <b>${counts?.generations||0}</b> generations<br>First ${timeCell(counts?.first_launch)} · Last ${timeCell(counts?.last_launch)}</section>${filter}${exports}${tables}<h2>Canvas click attempts received by this bridge</h2><p>Includes authenticated Canvas clicks that reached this bridge, even repeat clicks blocked by the one-visit rule. Canvas may prevent a click from reaching this tool, and visits directly to an external website are not counted.</p><table><tr><th>Timestamp (UTC)</th><th>Activity</th><th>User code</th><th>Opened by</th><th>Outcome</th><th>Generation</th><th>Live session</th></tr>${attemptHistory}</table><h2>Successful bridge redirects to activities</h2><p data-local-timezone>Times are converted to your browser’s local time zone when available; otherwise UTC is displayed. CSV exports always use UTC. A successful launch means the bridge issued a redirect, not necessarily that the destination opened.</p><table><tr><th>Timestamp (UTC)</th><th>Activity</th><th>User code</th><th>Opened by</th><th>Generation</th><th>Live session</th><th>Section</th><th>Redirect</th><th>Destination opened (UTC)</th></tr>${tbody}</table><p>Page ${page} · <a href="${escapeHtml(next.pathname+next.search)}">Next page</a></p><script defer src="/static/dashboard.js"></script>`));
}
// Export every row using stable keyset pagination, rather than silently
// truncating education records at an arbitrary LIMIT.
async function exportCsv(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url),course=url.searchParams.get('course')||'',deploy=url.searchParams.get('deployment')||'';
  const session=await authorize(req,env,course,deploy);
  if(!session)return error(403,'Instructor access required');
  const exportType=url.searchParams.get('type')||'launches';
  if(!['launches','identities','attempts'].includes(exportType))return error(400,'Unsupported CSV export');
  const identities=exportType==='identities';
  const attempts=exportType==='attempts';
  const link=url.searchParams.get('link')||'',user=url.searchParams.get('user')||'';
  const range=timeRange(url);if(!range)return error(400,TIME_HELP);
  const {since,until}=range;
  const columns=attempts
    ? ['attempt_id','attempted_at','deployment_id','course_id','link_id','resource_link_id','user_code','launch_role','outcome','launch_id','generation_id','live_session_id']
    : identities
    ? ['user_id','canvas_user_id','full_name','email','user_code','scope','link_id','key_version','section_ids','first_seen','last_seen']
    : ['id','event_time','institution','deployment_id','course_id','course_code','user_code','section_code','link_id','destination_origin','resource_link_id','status','redirect_status','error_code','key_version','generation_id','live_session_id','outbound_query_json','launch_role','destination_opened_at'];
  // Every export holds student records, so every export leaves a trace.
  await auditEvent(env,deploy,course,session.user,identities?'identity_export':exportType+'_export',
    {scope:identities?'identity_mapping':exportType,link:link||null,user:user||null,since:since||null,until:until||null}).run();
  const encoder=new TextEncoder();
  let lastTime='',lastId='',lastUser='',lastCode='',lastScope='',lastLink='',lastVersion='',finished=false;
  const stream=new ReadableStream<Uint8Array>({
    start(controller){controller.enqueue(encoder.encode(columns.join(',')+'\r\n'));},
    async pull(controller){
      if(finished){controller.close();return;}
      try {
        let query:string;
        const values:unknown[]=[deploy,course];
        if(attempts){
          const where=['deployment_id=?','course_id=?'];
          if(user){where.push('user_code=?');values.push(user);}
          if(link){where.push('link_id=?');values.push(link);}
          if(since){where.push('attempted_at>=?');values.push(since);}
          if(until){where.push('attempted_at<=?');values.push(until);}
          if(lastTime){where.push('(attempted_at>? OR (attempted_at=? AND attempt_id>?))');values.push(lastTime,lastTime,lastId);}
          query='SELECT '+columns.join(',')+' FROM launch_attempts WHERE '+where.join(' AND ')+' ORDER BY attempted_at,attempt_id LIMIT 400';
        }else if(identities){
          const where=['i.deployment_id=?','i.course_id=?'];
          if(user){where.push('c.user_code=?');values.push(user);}
          if(link){where.push('c.link_id=?');values.push(link);}
          if(lastUser){where.push('(i.user_id,c.user_code,c.scope,c.link_id,c.key_version)>(?,?,?,?,?)');values.push(lastUser,lastCode,lastScope,lastLink,lastVersion);}
          query='SELECT i.user_id,i.canvas_user_id,i.full_name,i.email,c.user_code,c.scope,c.link_id,c.key_version,'+
            '(SELECT group_concat(m.section_id, \';\') FROM section_memberships m WHERE m.deployment_id=i.deployment_id AND m.course_id=i.course_id AND m.user_id=i.user_id) AS section_ids,'+
            'i.first_seen,i.last_seen FROM identities i JOIN identity_codes c ON c.deployment_id=i.deployment_id AND c.course_id=i.course_id AND c.user_id=i.user_id '+
            'WHERE '+where.join(' AND ')+' ORDER BY i.user_id,c.user_code,c.scope,c.link_id,c.key_version LIMIT 400';
        }else{
          const where=['deployment_id=?','course_id=?'];
          if(user){where.push('user_code=?');values.push(user);}
          if(link){where.push('link_id=?');values.push(link);}
          if(since){where.push('event_time>=?');values.push(since);}
          if(until){where.push('event_time<=?');values.push(until);}
          if(lastTime){where.push('(event_time>? OR (event_time=? AND id>?))');values.push(lastTime,lastTime,lastId);}
          query='SELECT '+columns.map(c=>c==='destination_opened_at'?"(SELECT MIN(ae.received_at) FROM arrival_events ae WHERE ae.launch_id=launches.id AND ae.event_type='opened') AS destination_opened_at":c).join(',')+' FROM launches WHERE '+where.join(' AND ')+' ORDER BY event_time,id LIMIT 400';
        }
        const rows=(await env.DB.prepare(query).bind(...values).all<Record<string,unknown>>()).results;
        if(rows.length===0){finished=true;controller.close();return;}
        controller.enqueue(encoder.encode(rows.map(r=>columns.map(c=>csvCell(r[c])).join(',')).join('\r\n')+'\r\n'));
        if(identities){
          const last=rows[rows.length-1];lastUser=String(last.user_id);lastCode=String(last.user_code);lastScope=String(last.scope);lastLink=String(last.link_id);lastVersion=String(last.key_version);
        }else{
          const last=rows[rows.length-1];lastTime=String(attempts?last.attempted_at:last.event_time);lastId=String(attempts?last.attempt_id:last.id);
        }
        if(rows.length<400){finished=true;controller.close();}
      }catch(e){controller.error(e);}
    }
  });
  return new Response(stream,{status:200,headers:{...securityHeaders,'Content-Type':'text/csv; charset=utf-8',
    'Content-Disposition':'attachment; filename="bridge-'+exportType+'.csv"'}});
}
function csvCell(value:unknown):string{
  const raw=String(value??'');
  const neutral=/^\s*[=+\-@]/.test(raw)?"'"+raw:raw;
  return '"'+neutral.replace(/"/g,'""')+'"';
}
/**
 * Two choices for the course's own instructor. Both widen what people can see,
 * so both start off, and a teaching assistant can never open this page.
 */
async function manageSettings(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url);
  const form=req.method==='POST'?await parseForm(req):Object.fromEntries(url.searchParams);
  const course=form.course||'',deploy=form.deployment||'';
  const session=await authorize(req,env,course,deploy);
  if(!session)return error(403,'Verified instructor access required');
  if(session.access!=='instructor')return error(403,'Only the course instructor can change these settings.');
  const csrf=await hmac(env.SESSION_SECRET,'settings',deploy,course,session.user);
  const available=env.REQUEST_CANVAS_USER_ID==='1';
  let current=await courseSettings(env,deploy,course);
  if(req.method==='POST'){
    const origin=req.headers.get('origin');
    if(origin&&origin!==url.origin)return error(403,'Cross-origin settings change refused');
    if(form.csrf!==csrf)return error(403,'Invalid settings form token');
    const next={assistant_access:form.assistant_access==='on'?1:0,keep_canvas_user_id:available&&form.keep_canvas_user_id==='on'?1:0};
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO course_settings(deployment_id,course_id,assistant_access,keep_canvas_user_id,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(deployment_id,course_id) DO UPDATE SET assistant_access=excluded.assistant_access,keep_canvas_user_id=excluded.keep_canvas_user_id,updated_at=excluded.updated_at`)
        .bind(deploy,course,next.assistant_access,next.keep_canvas_user_id,new Date().toISOString()),
      env.DB.prepare('UPDATE identities SET canvas_user_id=NULL WHERE deployment_id=? AND course_id=? AND ?=0').bind(deploy,course,next.keep_canvas_user_id),
      auditEvent(env,deploy,course,session.user,'course_settings_changed',{from:current,to:next})
    ]);
    current=next;
  }
  const tick=(on:number)=>on?'checked':'';
  return response(html('Course settings',
    (req.method==='POST'?'<p role="status"><strong>Settings saved.</strong></p>':'')+
    '<p><a href="/instructor?course='+encodeURIComponent(course)+'&deployment='+encodeURIComponent(deploy)+'">Back to dashboard</a></p>'+
    '<p>These apply to this course only. Each change is recorded in the audit log.</p>'+
    '<form method="post" action="/instructor/settings"><input type="hidden" name="course" value="'+escapeHtml(course)+'"><input type="hidden" name="deployment" value="'+escapeHtml(deploy)+'"><input type="hidden" name="csrf" value="'+csrf+'">'+
    '<div class="field-row"><label><input type="checkbox" name="assistant_access" '+tick(current.assistant_access)+'> Let teaching assistants use the instructor pages</label>'+
    '<p class="field-help">They can then see the dashboard, create activities, manage sections and download every export, including the one that connects student codes to Canvas identities. They can’t change these settings. Turning this off ends their access at once.</p></div>'+
    '<div class="field-row"><label><input type="checkbox" name="keep_canvas_user_id" '+tick(current.keep_canvas_user_id)+(available?'':' disabled')+'> Keep each student’s Canvas user ID, for matching results to your roster</label>'+
    '<p class="field-help">'+(available
      ?'The numeric ID is added to the identity export when a student next opens an activity. It is never sent to an activity website. Turning this off deletes the IDs already kept for this course.'
      :'Not available here: this installation does not ask Canvas for the ID. The tool maintainer can turn that on.')+'</p></div>'+
    '<button>Save settings</button></form>'));
}
// Instructor-managed section membership fallback. A user must first have a
// cryptographically verified LTI launch before the instructor can map them.
async function manageSections(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url);
  const fields=req.method==='POST'?await parseForm(req):Object.fromEntries(url.searchParams);
  const course=fields.course||'',deploy=fields.deployment||'';
  const session=await authorize(req,env,course,deploy);
  if(!session)return error(403,'Verified instructor access required');
  const csrf=await hmac(env.SESSION_SECRET,'sections',deploy,course,session.user);
  if(req.method==='POST'){
    const origin=req.headers.get('origin');
    if(origin&&origin!==url.origin)return error(403,'Cross-origin section update refused');
    if(fields.csrf!==csrf)return error(403,'Invalid section form token');
    const user=(fields.user_id||'').trim(),section=(fields.section_id||'').trim();
    if(!/^[A-Za-z0-9_-]{1,150}$/.test(user)||!/^[A-Za-z0-9_-]{1,150}$/.test(section))
      return error(400,'Invalid user or section identifier');
    const found=await env.DB.prepare('SELECT user_id FROM identities WHERE deployment_id=? AND course_id=? AND user_id=?')
      .bind(deploy,course,user).first();
    if(!found)return error(400,'Student must first launch through verified LTI before a section can be assigned');
    if(fields.action==='remove'){
      await env.DB.prepare("DELETE FROM section_memberships WHERE deployment_id=? AND course_id=? AND user_id=? AND section_id=? AND source='instructor'")
        .bind(deploy,course,user,section).run();
    }else if(fields.action==='add'){
      await env.DB.prepare("INSERT OR IGNORE INTO section_memberships(deployment_id,course_id,user_id,section_id,source) VALUES(?,?,?,?,'instructor')")
        .bind(deploy,course,user,section).run();
    }else return error(400,'Unknown section operation');
    await env.DB.prepare('INSERT INTO audit_events(id,time,deployment_id,course_id,actor_id,action,details) VALUES(?,?,?,?,?,?,?)')
      .bind(randomId(),new Date().toISOString(),deploy,course,session.user,'section_'+fields.action,JSON.stringify({user,section})).run();
    return response('',303,'text/plain',{'Location':'/instructor/sections?course='+encodeURIComponent(course)+'&deployment='+encodeURIComponent(deploy)});
  }
  const all=await env.DB.prepare(
    "SELECT i.user_id,i.canvas_user_id,i.full_name,i.email, "+
    "(SELECT group_concat(m.section_id || ' [' || m.source || ']', '; ') FROM section_memberships m "+
    "WHERE m.deployment_id=i.deployment_id AND m.course_id=i.course_id AND m.user_id=i.user_id) AS section_ids "+
    "FROM identities i WHERE i.deployment_id=? AND i.course_id=? ORDER BY i.user_id LIMIT 500"
  ).bind(deploy,course).all<Record<string,unknown>>();
  const rows=all.results.map(row=>'<tr><td>'+escapeHtml(row.user_id)+'</td><td>'+escapeHtml(row.canvas_user_id||'not kept')+'</td><td>'+escapeHtml(row.full_name||'not released')+'</td><td>'+escapeHtml(row.section_ids||'unresolved')+'</td></tr>').join('');
  const configured=await env.DB.prepare('SELECT canvas_api_origin FROM deployments WHERE id=?').bind(deploy).first<{canvas_api_origin:string|null}>();
  const status=configured?.canvas_api_origin?'Canvas API origin configured (token status not displayed)':'Canvas API not configured; instructor mappings only';
  const base='<input type="hidden" name="course" value="'+escapeHtml(course)+'"><input type="hidden" name="deployment" value="'+escapeHtml(deploy)+'"><input type="hidden" name="csrf" value="'+csrf+'">';
  const form='<form method="post">'+base+
    '<label>Canvas LTI user ID, from the list below <input name="user_id" required maxlength="150"></label>'+
    '<label>Canvas section ID (instructor supplied) <input name="section_id" required maxlength="150"></label>'+
    '<button name="action" value="add">Add membership</button> <button name="action" value="remove">Remove instructor mapping</button></form>';
  return response(html('Instructor section mappings',
    '<p><a href="/instructor?course='+encodeURIComponent(course)+'&deployment='+encodeURIComponent(deploy)+'">Back to dashboard</a></p>'+
    '<p>'+escapeHtml(status)+'</p><p>A student must first open an activity through Canvas so this bridge can verify their identity. You can then add or remove an instructor-managed section mapping. Multiple section memberships are supported; manual mappings have not been verified against the Canvas API. An instructor-entered section takes precedence; otherwise the first lexicographically sorted Canvas section is used. Canvas API memberships are refreshed during section-enabled launches when the institution has configured an API token; on API failure, existing mappings remain available.</p>'+
    form+'<h2>Observed students and sections</h2><table><tr><th>Canvas LTI user ID</th><th>Canvas user ID</th><th>Name</th><th>Section IDs</th></tr>'+rows+'</table>'+
    '<p>Showing up to 500 observed students. This interface never exposes mappings to students or destination websites.</p>'));
}
// Optional server-to-server destination arrival reporting. The random 256-bit
// bearer credential is shown only once to a verified instructor. Never send it
// to browsers or append it to launch URLs.
const arrivalTypes=new Set(['opened','started','submitted','finished']);
async function receiveArrival(req:Request,env:Env):Promise<Response>{
  const auth=req.headers.get('Authorization')||'';
  if(!/^Bearer [A-Za-z0-9_-]{40,128}$/.test(auth))return error(401,'Destination credential required');
  const length=Number(req.headers.get('Content-Length')||0);
  if(length>4096)return error(413,'Arrival event too large');
  let payload:Record<string,unknown>;
  try {
    const raw=await req.text();if(raw.length>4096)return error(413,'Arrival event too large');
    payload=JSON.parse(raw);
    if(!payload||Array.isArray(payload)||typeof payload!=='object')throw new Error('Invalid payload');
  }catch{return error(400,'Invalid arrival event');}
  const link=payload.link,launch=payload.launch,event=payload.event,nonce=payload.nonce,observed=payload.observed_at;
  if(typeof link!=='string'||!/^[-a-zA-Z0-9]{1,80}$/.test(link)||
     typeof launch!=='string'||!/^[0-9a-f-]{36}$/i.test(launch)||
     typeof event!=='string'||!arrivalTypes.has(event)||
     typeof nonce!=='string'||!/^[A-Za-z0-9_-]{22,128}$/.test(nonce)||
     typeof observed!=='string')return error(400,'Invalid arrival fields');
  const observedTime=Date.parse(observed);
  if(!Number.isFinite(observedTime)||Math.abs(Date.now()-observedTime)>300000)return error(400,'Arrival timestamp outside accepted window');
  const token=auth.slice(7);
  const secretHash=await fingerprint(token);
  const key=await env.DB.prepare('SELECT link_id FROM arrival_credentials WHERE link_id=? AND token_hash=?')
    .bind(link,secretHash).first();
  if(!key)return error(401,'Invalid destination credential');
  const linked=await env.DB.prepare('SELECT id,event_time FROM launches WHERE id=? AND link_id=?')
    .bind(launch,link).first<{id:string;event_time:string}>();
  if(!linked || observedTime<Date.parse(linked.event_time)-300000 ||
     observedTime>Date.parse(linked.event_time)+48*60*60*1000)return error(403,'Launch is not eligible for arrival confirmation');
  const now=new Date().toISOString();
  try {
    const result=await env.DB.prepare('INSERT INTO arrival_events(id,launch_id,link_id,event_type,observed_at,received_at,nonce) VALUES(?,?,?,?,?,?,?)')
      .bind(randomId(),launch,link,event,observed,now,nonce).run();
    if(!result.success)return error(503,'Arrival event could not be recorded');
  }catch(e){
    if(e instanceof Error && /UNIQUE|constraint/i.test(e.message))return error(409,'Repeated destination event');
    return error(503,'Arrival event could not be recorded');
  }
  return response(JSON.stringify({recorded:true}),201,'application/json');
}
async function manageArrivalKeys(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url),fields=req.method==='POST'?await parseForm(req):Object.fromEntries(url.searchParams);
  const course=fields.course||'',deploy=fields.deployment||'';
  const session=await authorize(req,env,course,deploy);
  if(!session)return error(403,'Verified instructor access required');
  const csrf=await hmac(env.SESSION_SECRET,'arrival-admin',deploy,course,session.user);
  if(req.method==='POST'){
    const origin=req.headers.get('Origin');
    if(origin&&origin!==url.origin)return error(403,'Cross-origin key operation refused');
    if(fields.csrf!==csrf||fields.action!=='rotate')return error(403,'Invalid credential management request');
    const link=await env.DB.prepare('SELECT id,title FROM links WHERE id=? AND course_id=? AND deployment_id=?')
      .bind(fields.link_id||'',course,deploy).first<{id:string;title:string}>();
    if(!link)return error(404,'Link does not belong to this course');
    const key=urlToken(32),hashed=await fingerprint(key),at=new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO arrival_credentials(link_id,token_hash,created_at,updated_at,issued_by) VALUES(?,?,?,?,?) ON CONFLICT(link_id) DO UPDATE SET token_hash=excluded.token_hash,updated_at=excluded.updated_at,issued_by=excluded.issued_by')
        .bind(link.id,hashed,at,at,session.user),
      env.DB.prepare('INSERT INTO audit_events(id,time,deployment_id,course_id,actor_id,action,details) VALUES(?,?,?,?,?,?,?)')
        .bind(randomId(),at,deploy,course,session.user,'destination_key_rotation',link.id)
    ]);
    return response(html('Destination callback credential',
      '<p>This credential is shown <strong>only once</strong>. Save it as a secret on the destination server. Never place it in browser JavaScript, Canvas, a URL, or your GitHub repository.</p>'+
      '<p>Activity: '+escapeHtml(link.title)+'</p><p>Link ID: <code>'+escapeHtml(link.id)+'</code></p>'+
      '<p>Bearer token: <code id="callback-token">'+escapeHtml(key)+'</code></p>'+
      '<p>Send an authenticated HTTPS POST to <code>/api/arrival</code> with JSON fields <code>link</code>, <code>launch</code>, <code>event</code>, <code>nonce</code> and <code>observed_at</code>. Include <code>Authorization: Bearer &lt;token&gt;</code>.</p>'+
      '<p><a href="/instructor/arrival?course='+encodeURIComponent(course)+'&deployment='+encodeURIComponent(deploy)+'">Back to callback settings</a></p>'));
  }
  const rows=await env.DB.prepare('SELECT l.id,l.title,c.updated_at FROM links l LEFT JOIN arrival_credentials c ON c.link_id=l.id WHERE l.course_id=? AND l.deployment_id=? ORDER BY l.title')
    .bind(course,deploy).all<{id:string;title:string;updated_at:string|null}>();
  const options=rows.results.map(r=>'<option value="'+escapeHtml(r.id)+'">'+escapeHtml(r.title)+'</option>').join('');
  const tableRows=rows.results.map(r=>'<tr><td>'+escapeHtml(r.title)+'</td><td>'+escapeHtml(r.updated_at||'Not configured')+'</td></tr>').join('');
  return response(html('Destination arrival callbacks',
    '<p><a href="/instructor?course='+encodeURIComponent(course)+'&deployment='+encodeURIComponent(deploy)+'">Dashboard</a></p>'+
    '<p>Optional: a cooperating destination server can report that it received a student visit or activity event. Without this, the bridge only knows it issued a redirect, not that the destination opened. Rotate the secret if a destination server is compromised; previous credentials become invalid.</p>'+
    '<form method="post"><input type="hidden" name="course" value="'+escapeHtml(course)+'">'+
    '<input type="hidden" name="deployment" value="'+escapeHtml(deploy)+'">'+
    '<input type="hidden" name="csrf" value="'+csrf+'">'+
    '<label>Activity <select name="link_id">'+options+'</select></label>'+
    '<button name="action" value="rotate">Generate / rotate callback credential</button></form>'+
    '<table><tr><th>Activity</th><th>Last credential rotation (UTC)</th></tr>'+tableRows+'</table>'));
}
type DeepLinkContext={deployment_id:string;course_id:string;user_id:string;return_url:string;return_data:string;expires_at:number;consumed_at:number|null;link_id:string|null};
type LinkSettings={title:string;destination:string;scope:string;generationMode:GenerationMode;names:Partial<Record<OutboundName,string>>;fixed:Record<string,string>};

/** Check a submitted builder form. A string is the message to show beside it. */
function readLinkSettings(form:Record<string,string>,env:Env):LinkSettings|string {
  const title=(form.title||'').trim(),destination=(form.destination||'').trim();
  if(!title||!destination)return 'Enter an activity name and a destination URL.';
  if(title.length>120)return 'The activity name must be 120 characters or fewer.';
  if(!allowedDestination(destination,env.DESTINATION_ALLOWLIST||'',isLocalDevelopment(env)))
    return 'That destination is not on the approved list. Check the address, or ask the tool maintainer to have the website approved.';
  if(form.section_required==='on' && form.section!=='on')return 'To require a section, also include the section pseudonym in step 4.';
  const generationMode=form.generation_mode||'new_each_time';
  if(!isGenerationMode(generationMode))return 'Choose one of the listed repeat-visit rules.';
  // Preserve the instructor's exact forwarding contract on this link.
  // Empty or absent name fields mean the canonical default names.
  const names:Partial<Record<OutboundName,string>>={};
  for(const name of DEFAULT_PARAMS){
    const chosen=form['param_'+name];
    if(chosen!==undefined && chosen!==name)names[name]=chosen;
  }
  let fixed:Record<string,string>;
  try {
    validateForwardNames(names);
    // A preexisting destination query may contain unrelated fields, but no
    // instructor-defined fixed field can spoof a bridge-managed identifier.
    fixed=validateFixedParams(parseFixedParameters(form.fixed_params||''),names);
  }catch(e){return e instanceof Error?e.message:'Invalid outbound fields';}
  const scope=['global','course','activity'].includes(form.scope)?form.scope:'course';
  if(env.RESTRICTED_PILOT==='1' && (scope==='global'||form.live_code==='on'||generationMode==='once_per_student'||Object.keys(fixed).length))
    return 'Restricted pilot permits course/activity scopes and repeat visits only; fixed fields and live codes are disabled.';
  return {title,destination,scope,generationMode,names,fixed};
}

async function createLink(req:Request,env:Env):Promise<Response>{
  const url=new URL(req.url),now=Math.floor(Date.now()/1000);
  if(req.method==='GET'){
    const course=url.searchParams.get('course')||'',deployment=url.searchParams.get('deployment')||'';
    if(url.searchParams.has('deep_challenge')||url.searchParams.has('return'))return error(403,'Open the link builder from Canvas');
    const session=await authorize(req,env,course,deployment);if(!session)return error(403,'Instructor access required');
    return builderPage(env,{course,deployment,csrf:await hmac(env.SESSION_SECRET,'create',deployment,course,session.user)},'');
  }
  const origin=req.headers.get('origin');if(origin && origin!==url.origin)return error(403,'Cross-site request rejected');
  const form=await parseForm(req);
  let context:DeepLinkContext|null=null,course=form.course||'',deploy=form.deployment||'',user:string;
  if(form.deep_challenge){
    // Everything that matters comes from the stored, verified Canvas request;
    // course, return address and data in the form are never read.
    context=await env.DB.prepare('SELECT * FROM deep_link_contexts WHERE challenge=?').bind(form.deep_challenge).first<DeepLinkContext>();
    if(!context || context.expires_at<now || (context.consumed_at!==null && !context.link_id))
      return error(403,'This request from Canvas has expired. Close this window and choose the tool in Canvas again.');
    course=context.course_id;deploy=context.deployment_id;user=context.user_id;
    if(!await recentlyVerified(env,course,deploy,user))return error(403,'Instructor access required');
    // The same form sent twice, for example by a double click.
    if(context.link_id)return returnToCanvas(env,context,context.link_id);
  }else{
    const session=await authorize(req,env,course,deploy);if(!session)return error(403,'Instructor access required');
    user=session.user;
    if(form.csrf!==await hmac(env.SESSION_SECRET,'create',deploy,course,user))return error(403,'Invalid form token');
  }
  const settings=readLinkSettings(form,env);
  if(typeof settings==='string')return builderPage(env,{...form,course,deployment:deploy},settings);
  if(context && !env.TOOL_PRIVATE_JWK)return error(503,'Deep Linking signing key not configured');

  const existingVersion=await env.DB.prepare('SELECT key_version FROM links WHERE deployment_id=? AND course_id=? ORDER BY created_at LIMIT 1').bind(deploy,course).first<{key_version:string}>();
  const keyVersion=existingVersion?.key_version || activeKeyVersion(env);
  keyForVersion(env,keyVersion);
  const id=randomId(),at=new Date().toISOString(),on=(name:string)=>form[name]==='on'?1:0;
  const row=[id,deploy,course,settings.title,settings.destination,settings.scope,on('user'),on('course_code'),on('section'),on('link'),on('launch'),
    on('section_required'),user,at,keyVersion,settings.generationMode,on('live_code'),JSON.stringify(settings.names),JSON.stringify(settings.fixed),on('participation')];
  const challenge=context?form.deep_challenge:null;
  // For Canvas requests, the link is saved only while the request is unused and
  // the request is then marked used, all in one transaction.
  const results=await env.DB.batch([
    env.DB.prepare(`INSERT INTO links(id,deployment_id,course_id,title,destination,user_scope,forward_user,forward_course,forward_section,forward_link,forward_launch,section_required,created_by,created_at,key_version,generation_mode,live_code_required,parameter_names_json,fixed_params_json,forward_participation)
      SELECT ${row.map(()=>'?').join(',')} WHERE ? IS NULL OR EXISTS (SELECT 1 FROM deep_link_contexts WHERE challenge=? AND consumed_at IS NULL AND expires_at>=?)`)
      .bind(...row,challenge,challenge,now),
    env.DB.prepare('UPDATE deep_link_contexts SET consumed_at=?,link_id=? WHERE challenge=? AND consumed_at IS NULL AND EXISTS (SELECT 1 FROM links WHERE id=?)')
      .bind(now,id,challenge??'',id),
    env.DB.prepare(`INSERT INTO audit_events(id,time,deployment_id,course_id,actor_id,action,details)
      SELECT ?,?,?,?,?,'link_created',? WHERE EXISTS (SELECT 1 FROM links WHERE id=?)`)
      .bind(randomId(),at,deploy,course,user,JSON.stringify({link:id,destination:new URL(settings.destination).origin}),id)
  ]);
  if(context){
    if(results[0].meta.changes===1)return returnToCanvas(env,context,id);
    // Another copy of this form was saved a moment earlier; return its link.
    const winner=await env.DB.prepare('SELECT link_id FROM deep_link_contexts WHERE challenge=?').bind(challenge).first<{link_id:string|null}>();
    return winner?.link_id?returnToCanvas(env,context,winner.link_id):error(403,'This request from Canvas has expired. Close this window and choose the tool in Canvas again.');
  }
  return response(html('Link saved',`<p>Saved activity: <strong>${escapeHtml(settings.title)}</strong>. Link ID: <code>${escapeHtml(id)}</code></p><p>Saving here does not create a Canvas assignment. Use the Canvas external-tool / Deep Linking workflow to place this link for students; configure publishing, availability and due dates in Canvas.</p><a href="/instructor?course=${encodeURIComponent(course)}&deployment=${encodeURIComponent(deploy)}">Dashboard</a>`));
}

/** The signed answer to Canvas, sent from the frame in which Canvas opened the builder. */
async function returnToCanvas(env:Env,context:DeepLinkContext,linkId:string):Promise<Response>{
  if(!env.TOOL_PRIVATE_JWK)return error(503,'Deep Linking signing key not configured');
  const reg=await env.DB.prepare('SELECT * FROM deployments WHERE id=?').bind(context.deployment_id).first<Registration>();
  const link=await env.DB.prepare('SELECT title FROM links WHERE id=? AND deployment_id=? AND course_id=?').bind(linkId,context.deployment_id,context.course_id).first<{title:string}>();
  if(!reg||!link)return error(404,'Activity or registration missing');
  const destination=validatedDeepLinkReturn(context.return_url,reg,env);
  const token=await signDeepLink(env.TOOL_PRIVATE_JWK,reg.client_id,reg.issuer,{
    [LTI+'version']:'1.3.0',[LTI+'message_type']:'LtiDeepLinkingResponse',
    [deploymentClaim]:reg.deployment_id,
    ['https://purl.imsglobal.org/spec/lti-dl/claim/content_items']:[{type:'ltiResourceLink',title:link.title,url:new URL('/lti/launch',env.PUBLIC_BASE_URL).toString(),custom:{bridge_link_id:linkId}}],
    ['https://purl.imsglobal.org/spec/lti-dl/claim/data']:context.return_data
  });
  return response(html('Return to Canvas',`<p>The activity is saved. Press the button to add it to Canvas.</p><form id="return" method="post" action="${escapeHtml(destination.toString())}"><input type="hidden" name="JWT" value="${escapeHtml(token)}"><button>Return link to Canvas</button></form>`));
}

/** The link builder. With a message, it shows what was typed and what to correct. */
function builderPage(env:Env,form:Record<string,string>,message:string):Response {
  const pilot=env.RESTRICTED_PILOT==='1',fromCanvas=!!form.deep_challenge,resubmitted=!!message;
  const value=(name:string,initial='')=>escapeHtml(resubmitted?form[name]??initial:initial);
  const ticked=(name:string,initial:boolean)=>(resubmitted?form[name]==='on':initial)?'checked':'';
  const option=(name:string,id:string,label:string,initial:string)=>`<option value="${id}" ${(resubmitted&&form[name]||initial)===id?'selected':''}>${label}</option>`;
  const hiddenFields=['course','deployment','csrf','deep_challenge'].filter(name=>form[name])
    .map(name=>`<input type="hidden" name="${name}" value="${escapeHtml(form[name])}">`).join('');
  const generationOptions=GENERATION_MODES.filter(mode=>!pilot||mode!=='once_per_student')
    .map(mode=>option('generation_mode',mode,generationModeLabel(mode),'new_each_time')).join('');
  const forwarded:Array<{name:string;param:OutboundName;on:boolean;label:string;help:string}>=[
    {name:'user',param:'user',on:true,label:'Student pseudonym',help:'A stable code for the student within the selected scope. It is not their Canvas ID.'},
    {name:'course_code',param:'course',on:true,label:'Course pseudonym',help:'A code identifying the Canvas course without exposing its Canvas course ID.'},
    {name:'section',param:'section',on:false,label:'Section pseudonym',help:'Available only when the student’s section has been resolved. Use this for section-specific activities.'},
    {name:'link',param:'link',on:true,label:'Activity link ID',help:'Identifies this bridge activity link; useful when one destination serves several activities.'},
    {name:'launch',param:'launch',on:true,label:'Unique launch ID',help:'A new identifier for each successful visit from Canvas.'},
    {name:'participation',param:'participation',on:false,label:'Stable participation code',help:'A pseudonym unique to this student and activity link. Unlike a launch ID, it stays the same across repeat visits and is useful for joining exported survey responses.'}
  ];
  const fields=forwarded.map(f=>`<div class="field-row"><label><input type="checkbox" name="${f.name}" ${ticked(f.name,f.on)}> Include ${f.label}</label><label>URL parameter name <input name="param_${f.param}" maxlength="40" value="${value('param_'+f.param,f.param)}"></label><p class="field-help">${f.help}</p></div>`).join('');
  return response(html('Create external activity link',`${message?`<p role="alert"><strong>${escapeHtml(message)}</strong></p>`:''}<form method="post" action="/instructor/create">${hiddenFields}<p>Set up how students open an external activity from Canvas. The bridge checks their Canvas launch, creates the selected pseudonymous identifiers, and sends them to an approved destination. Canvas continues to manage publishing, due dates, and assignment availability.</p>${pilot?'<p>Restricted synthetic pilot: repeat visits and course/activity scopes only. Live codes, fixed fields and destination callbacks are unavailable.</p>':''}<h2>1. Choose the activity</h2><label>Activity name <input name="title" required maxlength="120" value="${value('title')}"></label><p class="field-help">Shown to instructors in the bridge dashboard; choose a name that distinguishes this activity from other links.</p><label>Destination URL <input name="destination" type="url" required size="70" placeholder="https://example.edu/activity" value="${value('destination')}"></label><p class="field-help">The complete HTTPS address students should open. The destination host must be on the institution’s approved list. The bridge appends the selected identifiers to this URL.</p><h2>2. Choose student identification and repeat-visit rules</h2><label>Student code scope <select name="scope">${option('scope','course','Within course (default)','course')}${pilot?'':option('scope','global','Global within deployment','course')}${option('scope','activity','Within activity','course')}</select></label><p class="field-help">Within course: the same student gets the same pseudonym across activities in this course. Within activity: different pseudonyms for different activities. Global within deployment: the same pseudonym across courses in this institution’s LTI deployment. No choice sends the student’s name or raw Canvas ID to the destination.</p><label>What happens when the same student opens this Canvas link again? <select name="generation_mode">${generationOptions}</select></label><p class="field-help">Once per student: only the first successful visit opens the destination. Reopen the same generation: later visits keep the same activity-attempt ID, but the destination must recognize it to restore progress. New generation each time: each visit starts with a new activity-attempt ID. Every successful visit also receives a unique launch ID. These rules apply separately to each Canvas placement.</p><h2>3. Optional live class code</h2><label><input type="checkbox" name="live_code" ${pilot?'disabled':ticked('live_code',false)}> Require a code for an instructor-managed live class session</label><p class="field-help">Students must enter a code from an open session before visiting the destination. After entering a valid code, students return to Canvas and open this activity again. Start and close sessions in Live sessions after saving this link. A shared code does not prove physical attendance.</p><h2>4. Choose which identifiers the destination receives</h2><p>These are pseudonymous identifiers added to the destination URL, not authentication credentials. Only enable fields the activity needs; the destination must not treat them as proof of identity. You can rename a field to match the destination's expected parameter name; names must be distinct and cannot reuse another reserved bridge field.</p><p><strong>Always sent:</strong> the activity-attempt ID (<code>generation</code>), and the class session ID when a live code is required. With “Reopen the same generation”, the attempt ID stays the same for each student in this activity, so the destination can recognize a returning student even if you leave every field below off.</p>${fields}<h2>5. Optional fixed fields</h2><label>Additional fixed URL parameters (one name=value pair per line)<textarea name="fixed_params" rows="3" maxlength="3000" ${pilot?'disabled':''} placeholder="study=pilot&#10;wave=1">${value('fixed_params')}</textarea></label><p class="field-help">These fields are sent with every launch of this activity. Do not include a password, authentication token, student identity, or other private data. Maximum 12 fields; fixed fields cannot override bridge identifiers.</p><label><input type="checkbox" name="section_required" ${ticked('section_required',false)}> Block launch until the student’s section is resolved</label><p class="field-help">Requires Section pseudonym to be enabled above. If no section is available from Canvas or an instructor mapping, the student cannot open the activity.</p><button>Save ${fromCanvas?'and return to Canvas':'activity link'}</button><p class="field-help">${fromCanvas?'This saves the activity and then hands it back to Canvas.':'This saves the activity in the bridge. It does not create a Canvas assignment; use the institution’s Canvas Deep Linking workflow to place the link in Canvas.'}</p></form>`),message?400:200);
}
export default {
  async fetch(req:Request,env:Env):Promise<Response>{
    // Intercept *every* route, including redirects and errors, so no response
    // inherits the generic frame-ancestors https: fallback.
    const result=await (async ():Promise<Response>=>{
    try{
      assertSwitches(env);
      const path=new URL(req.url).pathname;
      if(path==='/health')return response(JSON.stringify({status:'ok'}),200,'application/json');
      if(path==='/lti/config.json'&&req.method==='GET')return env.DEMO_ONLY==='1'?error(403,'Synthetic demo cannot be registered in Canvas'):response(JSON.stringify(canvasDeveloperKey(env.PUBLIC_BASE_URL,env.REQUEST_CANVAS_USER_ID==='1')),200,'application/json');
      if(env.RESTRICTED_PILOT==='1' && ['/instructor/arrival','/api/arrival','/instructor/live','/lti/live-code'].includes(path))return error(403,'Feature disabled in restricted pilot');
      if(path==='/static/platform-storage.js'&&req.method==='GET')return response(platformStorageScript,200,'text/javascript; charset=utf-8');
      if(path==='/static/forward.js'&&req.method==='GET')return response(forwardScript,200,'text/javascript; charset=utf-8');
      if(path==='/static/dashboard.js'&&req.method==='GET')return response(dashboardScript,200,'text/javascript; charset=utf-8');
      if(path==='/lti/jwks')return env.TOOL_PRIVATE_JWK?response(JSON.stringify({keys:[publicJwk(env.TOOL_PRIVATE_JWK)]}),200,'application/json'):error(503,'Signing key unavailable');
      if(path==='/lti/login'&&['GET','POST'].includes(req.method))return await login(req,env);
      // Await each handler: a bare return would let its failure skip the catch below.
      if(path==='/lti/launch'&&req.method==='POST')return await launch(req,env);
      if(path==='/instructor/continue'&&['GET','POST'].includes(req.method))return await continueInstructor(req,env);
      if(path==='/instructor'&&req.method==='GET')return await dashboard(req,env);
      if(path==='/instructor/sections'&&['GET','POST'].includes(req.method))return await manageSections(req,env);
      if(path==='/instructor/settings'&&['GET','POST'].includes(req.method))return await manageSettings(req,env);
      if(path==='/instructor/create'&&['GET','POST'].includes(req.method))return await createLink(req,env);
      if(path==='/instructor/live'&&['GET','POST'].includes(req.method))return await manageLiveSessions(req,env);
      if(path==='/lti/live-code'&&req.method==='POST')return await submitLiveCode(req,env);
      if(path==='/instructor/arrival'&&['GET','POST'].includes(req.method))return await manageArrivalKeys(req,env);
      if(path==='/api/arrival'&&req.method==='POST')return await receiveArrival(req,env);
      if(path==='/instructor/export'&&req.method==='GET')return await exportCsv(req,env);
      if(path==='/')return response(html('LTI Link Bridge','<p>Launch from your learning management system to access this tool.</p>'));
      return error(404,'Not found');
    }catch(err){return launchFailure('request',err,500);}
    })();
    try {
      const headers=new Headers(result.headers);
      headers.set('Content-Security-Policy',canvasContentSecurityPolicy(env));
      return new Response(result.body,{status:result.status,statusText:result.statusText,headers});
    }catch {
      return error(500,'The bridge security configuration is unavailable.');
    }
  },
  async scheduled(_event:ScheduledController,env:Env):Promise<void>{
    assertSwitches(env);
    await runRetention(env);
  }
} satisfies ExportedHandler<Env>;
