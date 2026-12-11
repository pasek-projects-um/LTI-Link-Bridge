// Generates nonsecret config/SQL only. Does not provision or deploy.
import {writeFileSync,existsSync} from 'node:fs';
import {inspectDeployment} from './preflight.mjs';
const [platformRaw,bridgeRaw,dbid]=process.argv.slice(2);
function origin(v){const u=new URL(v);if(u.protocol!=='https:'||u.pathname!=='/'||u.search||u.hash||u.username||u.password||['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw Error('Approved HTTPS origins required');return u.origin;}
const platform=origin(platformRaw),bridge=origin(bridgeRaw);
if(platform===bridge)throw Error('Platform and demo bridge must have distinct origins');
const demo={name:'lti-bridge-demo-platform',main:'src/demo-platform.ts',compatibility_date:'2026-09-01',vars:{DEMO_PUBLIC_ORIGIN:platform,DEMO_BRIDGE_ORIGIN:bridge}};
const config={name:'lti-bridge-demo-tool',main:'src/index.ts',compatibility_date:'2026-09-01',d1_databases:[{binding:'DB',database_name:'lti-bridge-demo-only',database_id:dbid,migrations_dir:'migrations'}],triggers:{crons:['0 5 * * *']},vars:{PUBLIC_BASE_URL:bridge,SESSION_TTL_SECONDS:'1800',CANVAS_ALLOWED_ORIGINS:platform,RETENTION_ENABLED:'0',DESTINATION_ALLOWLIST:new URL(platform).hostname,RESTRICTED_PILOT:'1',REQUIRE_BROWSER_STATE:'1',DEMO_ONLY:'1',DEMO_PLATFORM_ORIGIN:platform}};
const reg={id:'demo-registration',institution:'synthetic-demo',issuer:platform,client_id:'bridge-demo-client',deployment_id:'bridge-demo-deployment',auth_url:platform+'/authorize',jwks_url:platform+'/jwks',deep_link_return_origins:platform};
const errors=inspectDeployment(config,reg);if(errors.length)throw Error(errors.join('; '));
const q=x=>"'"+String(x).replaceAll("'","''")+"'";
const fields=['id','institution','issuer','client_id','deployment_id','auth_url','jwks_url','deep_link_return_origins'];
const sql='INSERT INTO deployments('+fields.join(',')+') VALUES('+fields.map(k=>q(reg[k])).join(',')+');\n'+
'INSERT INTO links(id,deployment_id,course_id,title,destination,user_scope,forward_user,forward_course,forward_section,forward_link,forward_launch,section_required,created_by,created_at) VALUES('+['demo-activity',reg.id,'demo-course','Synthetic review activity',platform+'/activity','course'].map(q).join(',')+",1,1,1,1,1,0,'demo-instructor',strftime('%Y-%m-%dT%H:%M:%fZ','now'));\n";
if(['demo-platform.json','demo-bridge.json','demo-bootstrap.sql'].some(existsSync))throw Error('Demo output already exists; review existing files before replacing them');
for(const [path,data] of [['demo-platform.json',JSON.stringify(demo,null,2)+'\n'],['demo-bridge.json',JSON.stringify(config,null,2)+'\n'],['demo-bootstrap.sql',sql]])writeFileSync(path,data,{flag:'wx',mode:0o600});
console.log('Created nonsecret demo configurations and bootstrap SQL. Do not use a Canvas pilot/production database. No cloud resources changed.');
