// Local-only signed simulator. Never expose this listener to the Internet.
import {spawn,spawnSync} from 'node:child_process';
const npx=process.platform==='win32'?'npx.cmd':'npx';
function run(command,args){const result=spawnSync(command,args,{stdio:'inherit'});if(result.status!==0)process.exit(result.status||1);}
run(process.execPath,['simulator/setup.mjs']);
run(npx,['wrangler','d1','migrations','apply','DB','--local']);
run(npx,['wrangler','d1','execute','DB','--local','--file=.simulator/bootstrap.sql']);
const children=[spawn(process.execPath,['simulator/server.mjs'],{stdio:'inherit'}),spawn(npx,['wrangler','dev','--local','--port','8787'],{stdio:'inherit'})];
let closing=false;
function stop(code){if(closing)return;closing=true;for(const child of children)child.kill();process.exitCode=code;}
for(const child of children){child.on('exit',code=>stop(code||0));child.on('error',()=>stop(1));}
process.on('SIGINT',()=>stop(0));process.on('SIGTERM',()=>stop(0));
console.log('Once both listeners are ready, open http://localhost:8788. Synthetic accounts only.');
