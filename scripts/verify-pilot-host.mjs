// Read-only deployed endpoint checks. No real LTI launches, no secrets printed.
import {readFileSync} from 'node:fs';
import {inspectDeployment} from './preflight.mjs';
const path=process.argv[2];
if(!path)throw Error('Usage: node scripts/verify-pilot-host.mjs pilot.json');
const config=JSON.parse(readFileSync(path,'utf8'));
const issues=inspectDeployment(config);
if(config.vars?.RESTRICTED_PILOT!=='1')issues.push('Restricted profile required');
if(issues.length)throw Error(issues.join('; '));
const base=new URL(config.vars.PUBLIC_BASE_URL);
async function json(path){
 const result=await fetch(new URL(path,base),{redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!result.ok)throw Error(path+' returned '+result.status);
 if(!result.headers.get('cache-control')?.includes('no-store'))throw Error(path+' missing no-store');
 return result.json();
}
const health=await json('/health');
if(health.status!=='ok')throw Error('Unexpected liveness response');
const jwks=await json('/lti/jwks');
if(jwks.keys?.length!==1||jwks.keys.some(k=>k.kty!=='RSA'||!k.n||!k.e||!k.kid||['d','p','q','dp','dq','qi','oth','k'].some(x=>Object.hasOwn(k,x))))throw Error('Unexpected or private key material in JWKS');
const c=await json('/lti/config.json');
if(c.target_link_uri!==new URL('/lti/launch',base).href||c.oidc_initiation_url!==new URL('/lti/login',base).href||c.public_jwk_url!==new URL('/lti/jwks',base).href||c.scopes?.length!==0||c.extensions?.[0]?.privacy_level!=='anonymous')throw Error('Unexpected registration configuration');
const deny=await fetch(new URL('/instructor/export?type=identities',base),{redirect:'error',signal:AbortSignal.timeout(10000)});
if(deny.status!==403)throw Error('Anonymous identity export was not denied');
console.log('PASS: HTTPS liveness, public JWKS, registration URLs, anonymous export denied. Not a Canvas acceptance test.');
