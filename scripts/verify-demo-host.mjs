// Read-only HTTPS smoke checks for the distinct demo platform and bridge. No credentials.
import {readFileSync} from 'node:fs';
const [p='demo-platform.json',b='demo-bridge.json']=process.argv.slice(2);
const platform=JSON.parse(readFileSync(p,'utf8')).vars,bridge=JSON.parse(readFileSync(b,'utf8')).vars;
const a=new URL(platform.DEMO_PUBLIC_ORIGIN),c=new URL(bridge.PUBLIC_BASE_URL);
if(a.protocol!=='https:'||c.protocol!=='https:'||a.origin===c.origin||bridge.DEMO_ONLY!=='1'||platform.DEMO_BRIDGE_ORIGIN!==c.origin||bridge.DEMO_PLATFORM_ORIGIN!==a.origin)throw Error('Demo configuration mismatch');
async function read(host,path,status){
 const res=await fetch(new URL(path,host),{redirect:'error',signal:AbortSignal.timeout(10000)});
 if(res.status!==status||!res.headers.get('cache-control')?.includes('no-store'))throw Error(path+' returned unexpected status or cache policy');
 return res;
}
for(const [host,path] of [[a,'/jwks'],[c,'/lti/jwks']]){
 const jwks=await (await read(host,path,200)).json();
 if(jwks.keys?.length!==1||jwks.keys.some(k=>k.kty!=='RSA'||!k.n||!k.e||!k.kid||['d','p','q','dp','dq','qi','oth','k'].some(x=>Object.hasOwn(k,x))))throw Error('Unexpected JWKS');
}
const health=await (await read(a,'/health',200)).json();
if(health.synthetic!==true||health.status!=='ok')throw Error('Missing synthetic marker');
await read(c,'/health',200);
await read(a,'/start?scenario=student-one',403);
await read(c,'/lti/config.json',403);
await read(c,'/instructor/export?type=identities',403);
console.log('PASS: separate HTTPS endpoints, public keys, synthetic marker, denied anonymous signing/export and Canvas registration. Complete the authenticated synthetic workflow separately.');
