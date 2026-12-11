// Separate, access-gated synthetic LTI platform. Never register with real Canvas.
// Deploy on a distinct HTTPS hostname with independent secrets and a demo-only bridge/D1.
import {SignJWT,importJWK,jwtVerify,type JWK,type JWTVerifyGetKey} from 'jose';
import {LTI,INSTRUCTOR,hmac,urlToken,publicJwk,platformKeys,fingerprint} from './crypto.ts';
import {escapeHtml as esc} from './links.ts';
interface DemoEnv {DEMO_PUBLIC_ORIGIN:string;DEMO_BRIDGE_ORIGIN:string;DEMO_SESSION_SECRET:string;DEMO_ACCESS_PASSWORD:string;DEMO_PLATFORM_PRIVATE_JWK:string}
const client='bridge-demo-client',deployment='bridge-demo-deployment',course='demo-course',deep='https://purl.imsglobal.org/spec/lti-dl/claim/';
const names=['instructor','deep','student-one','student-two'] as const;
type Scenario=typeof names[number];
const scenarios=new Set<string>(names);
const tokenPattern=/^[A-Za-z0-9_-]{32}$/;
const linkPattern=/^(demo-activity|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
function origin(raw:string){const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw Error('Invalid demo origin');return u.origin;}
function headers(bridge:string){return {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'strict-origin','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' "+bridge+"; frame-ancestors 'none'; base-uri 'none'"};}
function page(bridge:string,title:string,body:string,status=200,extra:Record<string,string>={}){return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>body{font:17px system-ui;max-width:48rem;margin:2rem auto;padding:1rem;color:#172339}a{color:#2451a0}a,button,input{font:inherit}button,input{padding:.5rem;max-width:100%;box-sizing:border-box}a:focus-visible,input:focus-visible,button:focus-visible{outline:3px solid #2451a0}li{margin:.75rem 0}code{overflow-wrap:anywhere}</style><main><h1>'+esc(title)+'</h1><p><strong>Synthetic demonstration only — no actual Canvas or student records.</strong></p>'+body+'</main></html>',{status,headers:{...headers(bridge),...extra}});}
function redirect(bridge:string,url:string,extra:Record<string,string>={}){return new Response(null,{status:303,headers:{...headers(bridge),Location:url,...extra}});}
function json(bridge:string,data:unknown){return new Response(JSON.stringify(data),{headers:{...headers(bridge),'Content-Type':'application/json'}});}
function equal(a:string,b:string){if(a.length!==b.length)return false;let different=0;for(let i=0;i<a.length;i++)different|=a.charCodeAt(i)^b.charCodeAt(i);return different===0;}
const now=()=>Math.floor(Date.now()/1000);
async function session(req:Request,env:DemoEnv){const value=req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('demo_session='))?.slice(13)||'';const [expiry,nonce,signature,...rest]=value.split('.');if(rest.length||!/^\d{10}$/.test(expiry)||Number(expiry)<=now()||!tokenPattern.test(nonce||'')||!equal(signature||'',await hmac(env.DEMO_SESSION_SECRET,'demo-session',expiry,nonce)))return null;return value;}
const loginForm='<form method="post" action="/access"><label>Review access code <input type="password" name="password" required autocomplete="current-password"></label><button>Open demonstration</button></form><p>Request the access code from the tool maintainer. Do not enter university credentials.</p>';
export async function demoFetch(req:Request,env:DemoEnv,resolveKeys?:JWTVerifyGetKey):Promise<Response>{
 let bridge='';
 try{
  const platform=origin(env.DEMO_PUBLIC_ORIGIN);bridge=origin(env.DEMO_BRIDGE_ORIGIN);
  if(platform===bridge||env.DEMO_ACCESS_PASSWORD.length<32||!env.DEMO_PLATFORM_PRIVATE_JWK||!env.DEMO_SESSION_SECRET)throw Error('Demo configuration incomplete');
  const u=new URL(req.url);if(u.origin!==platform)return page(bridge,'Unknown host','',421);
  if(req.method==='GET'&&u.pathname==='/health')return json(bridge,{status:'ok',synthetic:true});
  if(req.method==='GET'&&u.pathname==='/jwks')return json(bridge,{keys:[publicJwk(env.DEMO_PLATFORM_PRIVATE_JWK)]});
  if(req.method==='POST'&&u.pathname==='/access'){
   if(req.headers.get('origin')!==platform)return page(bridge,'Access refused','',403);
   const supplied=(await req.formData()).get('password');
   if(typeof supplied!=='string'||supplied.length>256||!equal(await fingerprint(supplied),await fingerprint(env.DEMO_ACCESS_PASSWORD)))return page(bridge,'Access refused',loginForm,403);
   const expiry=String(now()+1800),nonce=urlToken();
   const value=expiry+'.'+nonce+'.'+await hmac(env.DEMO_SESSION_SECRET,'demo-session',expiry,nonce);
   return redirect(bridge,platform+'/',{'Set-Cookie':'demo_session='+value+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=1800'});
  }
  // Deep Linking return is a signed cross-site POST, not a cookie-authenticated request.
  if(req.method==='POST'&&u.pathname==='/return'){
   if(req.headers.get('origin')!==bridge)return page(bridge,'Return refused','',403);
   const jwt=(await req.formData()).get('JWT');
   if(typeof jwt!=='string'||jwt.length>100000)return page(bridge,'Return refused','',403);
   const {payload}=await jwtVerify(jwt,resolveKeys||platformKeys(bridge+'/lti/jwks'),{issuer:client,audience:platform,algorithms:['RS256'],requiredClaims:['iat','exp']});
   const data=String(payload[deep+'data']||'');const [expiry,nonce,sig]=data.split('.');
   if(payload[LTI+'message_type']!=='LtiDeepLinkingResponse'||payload[LTI+'version']!=='1.3.0'||payload[LTI+'deployment_id']!==deployment||
    !/^\d{10}$/.test(expiry)||Number(expiry)<=now()||!tokenPattern.test(nonce||'')||!equal(sig||'',await hmac(env.DEMO_SESSION_SECRET,'demo-deep-return',expiry,nonce)))return page(bridge,'Return refused','',403);
   const items=payload[deep+'content_items'];
   if(!Array.isArray(items)||items.length!==1||items[0]?.type!=='ltiResourceLink'||items[0]?.url!==bridge+'/lti/launch'||!linkPattern.test(items[0]?.custom?.bridge_link_id||''))return page(bridge,'Unsupported content item','',400);
   const link=items[0].custom.bridge_link_id;
   return page(bridge,'Signed Deep Linking response accepted','<p>Simulated Canvas verified the tool signature and received a resource link.</p><p><a href="/start?scenario=student-one&amp;link='+esc(link)+'">Launch the new activity as synthetic student one</a></p><a href="/">Return to demonstration</a>');
  }
  // Destination may be reached without the platform cookie; display only expected formats.
  if(req.method==='GET'&&u.pathname==='/activity'){
   const allowed=[['user',/^U_[A-Za-z0-9_-]{27}$/],['course',/^C_[A-Za-z0-9_-]{27}$/],['section',/^S_[A-Za-z0-9_-]{27}$/],['launch',linkPattern],['link',linkPattern]] as const;
   const rows=allowed.map(([k,pattern])=>{const v=u.searchParams.get(k)||'';return '<li>'+k+': <code>'+esc(pattern.test(v)?v:'not supplied')+'</code></li>';}).join('');
   return page(bridge,'External activity opened','<p>These are correlation identifiers, not proof of identity or completion.</p><ul>'+rows+'</ul><a href="/">Return to demonstration</a>');
  }
  const access=await session(req,env);
  if(!access)return page(bridge,'LTI Link Bridge review demo',loginForm,u.pathname==='/'?200:403);
  if(req.method==='GET'&&u.pathname==='/'){
   return page(bridge,'Review the signed LTI workflow','<p>Choose a fixed synthetic role. Demo records are shared among authorized reviewers; never enter real data, names, email or credentials.</p><ul>'+names.map(s=>'<li><a href="/start?scenario='+s+'">'+esc(s==='deep'?'Instructor: create a Canvas activity':s==='instructor'?'Instructor: dashboard and CSV':s==='student-one'?'Student one: launch activity':'Student two: launch activity')+'</a></li>').join('')+'</ul><form method="post" action="/logout"><button>Sign out</button></form>');
  }
  if(req.method==='POST'&&u.pathname==='/logout'&&req.headers.get('origin')===platform)return redirect(bridge,platform+'/',{'Set-Cookie':'demo_session=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'});
  if(req.method==='GET'&&u.pathname==='/start'){
   const scenario=u.searchParams.get('scenario')||'',link=u.searchParams.get('link')||'demo-activity';
   if(!scenarios.has(scenario)||!linkPattern.test(link))return page(bridge,'Unknown synthetic scenario','',400);
   const expiry=String(now()+300),nonce=urlToken();
   const hint=[scenario,link,expiry,nonce,await hmac(env.DEMO_SESSION_SECRET,'demo-login',access,scenario,link,expiry,nonce)].join('.');
   const target=new URL('/lti/login',bridge);for(const [k,v] of Object.entries({iss:platform,client_id:client,target_link_uri:bridge+'/lti/launch',login_hint:hint,lti_message_hint:'synthetic-review'}))target.searchParams.set(k,v);
   return redirect(bridge,target.href);
  }
  if(req.method==='GET'&&u.pathname==='/authorize'){
   const p=u.searchParams, state=p.get('state')||'',nonce=p.get('nonce')||'';
   const [scenario,link,expiry,hintNonce,signature,...rest]=(p.get('login_hint')||'').split('.');
   if(rest.length||!scenarios.has(scenario)||!linkPattern.test(link||'')||!/^\d{10}$/.test(expiry)||Number(expiry)<=now()||!tokenPattern.test(hintNonce||'')||
      !equal(signature||'',await hmac(env.DEMO_SESSION_SECRET,'demo-login',access,scenario,link,expiry,hintNonce))||!tokenPattern.test(state)||!tokenPattern.test(nonce)||
      p.get('client_id')!==client||p.get('redirect_uri')!==bridge+'/lti/launch'||p.get('scope')!=='openid'||p.get('response_type')!=='id_token'||p.get('response_mode')!=='form_post'||p.get('prompt')!=='none'||p.get('lti_message_hint')!=='synthetic-review')return page(bridge,'Authorization refused','',403);
   const teacher=scenario==='instructor'||scenario==='deep',isDeep=scenario==='deep';
   const subject=teacher?'demo-instructor':scenario==='student-one'?'demo-student-one':'demo-student-two';
   const claims:Record<string,unknown>={nonce,[LTI+'version']:'1.3.0',[LTI+'message_type']:isDeep?'LtiDeepLinkingRequest':'LtiResourceLinkRequest',[LTI+'deployment_id']:deployment,[LTI+'target_link_uri']:bridge+'/lti/launch',[LTI+'roles']:[teacher?INSTRUCTOR:'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'],[LTI+'context']:{id:course,title:'Synthetic review course'},[LTI+'resource_link']:{id:teacher?'demo-teacher-placement':'demo-placement-'+link}};
   if(!teacher)claims[LTI+'custom']={bridge_link_id:link,bridge_section_ids:scenario==='student-one'?'101':'102'};
   if(isDeep){const exp=String(now()+600),random=urlToken();const data=exp+'.'+random+'.'+await hmac(env.DEMO_SESSION_SECRET,'demo-deep-return',exp,random);claims[deep+'deep_linking_settings']={deep_link_return_url:platform+'/return',data,accept_types:['ltiResourceLink'],accept_presentation_document_targets:['window']};}
   const privateJwk=JSON.parse(env.DEMO_PLATFORM_PRIVATE_JWK) as JWK;
   const key=await importJWK(privateJwk,'RS256');
   const jwt=await new SignJWT(claims).setProtectedHeader({alg:'RS256',kid:privateJwk.kid||'bridge-v1'}).setIssuer(platform).setAudience(client).setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(key);
   return page(bridge,'Continue signed launch','<form method="post" action="'+esc(bridge+'/lti/launch')+'"><input type="hidden" name="state" value="'+esc(state)+'"><input type="hidden" name="id_token" value="'+esc(jwt)+'"><button>Continue to link bridge</button></form>');
  }
  return page(bridge,'Not found','',404);
 }catch{return page(bridge,'Demo request unsuccessful','<p>Check the authorized demonstration configuration or contact the maintainer.</p>',403);}
}
export default {fetch(req:Request,env:DemoEnv){return demoFetch(req,env);}} satisfies ExportedHandler<DemoEnv>;
