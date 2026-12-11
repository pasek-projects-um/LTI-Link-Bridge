// Generate SQL only; never write to a database implicitly.
import {readFileSync} from 'node:fs';
import {inspectDeployment} from './preflight.mjs';
const [configPath,registrationPath]=process.argv.slice(2);
if(!configPath||!registrationPath)throw new Error('Usage: npm run --silent pilot:registration -- <config.json> <registration.json>');
const config=JSON.parse(readFileSync(configPath,'utf8'));
const reg=JSON.parse(readFileSync(registrationPath,'utf8'));
const issues=inspectDeployment(config,reg);
if(config.vars?.RESTRICTED_PILOT!=='1')issues.push('Restricted pilot configuration required');
if(typeof reg.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(reg.id))issues.push('A valid internal registration id is required');
if(issues.length){console.error(issues.join('\n'));process.exit(1);}
const q=v=>v==null?'NULL':"'"+String(v).replaceAll("'","''")+"'";
const fields=['id','institution','issuer','client_id','deployment_id','auth_url','jwks_url','deep_link_return_origins','canvas_api_origin'];
console.log('INSERT INTO deployments('+fields.join(',')+') VALUES('+fields.map(k=>q(reg[k])).join(',')+');');
