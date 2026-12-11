// npm audit is an external advisory lookup. Distinguish registry failures from a clean result.
import {spawnSync} from 'node:child_process';
import {writeFileSync,mkdirSync} from 'node:fs';
const npm=process.platform==='win32'?'npm.cmd':'npm';
mkdirSync('audit-evidence',{recursive:true});
let fail=false;
for(const [label,args] of [['runtime',['--omit=dev']],['full',[]]]){
 const result=spawnSync(npm,['audit','--json',...args],{encoding:'utf8',maxBuffer:16*1024*1024});
 let report;
 try{report=JSON.parse(result.stdout);}catch{report={error:{code:'AUDIT_UNAVAILABLE'}};}
 if(!report.metadata?.vulnerabilities||report.error){
   console.log('AUDIT '+label+' unavailable');fail=true;
 }else{
   const counts=report.metadata.vulnerabilities;
   console.log('AUDIT '+label+' '+JSON.stringify(counts));
   for(const [name,v] of Object.entries(report.vulnerabilities||{}))console.log('ADVISORY '+label+' '+JSON.stringify({name,severity:v.severity,isDirect:v.isDirect,range:v.range,fixAvailable:v.fixAvailable,via:v.via.map(a=>typeof a==='string'?a:{title:a.title,url:a.url,severity:a.severity})}));
   if(counts.high||counts.critical)fail=true;
 }
 writeFileSync('audit-evidence/'+label+'.json',JSON.stringify(report,null,2)+'\n');
}
process.exitCode=fail?1:0;
