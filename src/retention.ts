interface RetentionEnv {
  DB:D1Database; RETENTION_ENABLED?:string;
  RETENTION_LAUNCH_DAYS?:string; RETENTION_IDENTITY_DAYS?:string; RETENTION_AUDIT_DAYS?:string;
}
export interface RetentionLimits { rows:number; rounds:number; }
export interface RetentionReport {
  /** Rows removed per stage. Counts only, never identifiers. */
  removed:Record<string,number>;
  /** Stages that still had rows waiting when this run reached its limit. */
  unfinished:string[];
}
function days(name:string,value:string|undefined,minimum:number):number{
  if(!value||!/^[0-9]+$/.test(value))throw new Error(name+' must be explicitly configured');
  const number=Number(value);
  if(!Number.isSafeInteger(number)||number<minimum||number>3650)throw new Error(name+' outside safe bounds');
  return number;
}
const cutoff=(now:number,days:number)=>new Date(now-days*86400000).toISOString();

/**
 * Daily cleanup. Each statement removes at most `rows` rows, and a stage repeats
 * up to `rounds` times while it is still finding full batches, so a busy day is
 * cleared the same night and one run still cannot exhaust D1's limits.
 *
 * Stages run independently: a failure in one is reported at the end and does not
 * keep the others from deleting what the institution's policy says must go.
 * Educational records are untouched until RETENTION_ENABLED=1 and all three
 * periods are configured.
 */
export async function runRetention(env:RetentionEnv,now=Date.now(),limits:RetentionLimits={rows:1000,rounds:10}):Promise<RetentionReport>{
  const report:RetentionReport={removed:{},unfinished:[]};
  const failed:string[]=[];
  const {rows,rounds}=limits;
  async function stage(name:string,statements:()=>D1PreparedStatement[]):Promise<void>{
    let total=0,full=false;
    try{
      for(let round=0;round<rounds;round++){
        const changes=(await env.DB.batch(statements())).map(r=>r.meta.changes);
        total+=changes.reduce((a,b)=>a+b,0);
        full=changes.some(n=>n>=rows);
        if(!full)break;
      }
      if(full)report.unfinished.push(name);
    }catch{failed.push(name);}
    report.removed[name]=total;
  }

  const unix=Math.floor(now/1000);
  await stage('sign_in_state',()=>[
    env.DB.prepare('DELETE FROM oidc_states WHERE state IN (SELECT state FROM oidc_states WHERE expires_at<? LIMIT ?)').bind(unix,rows),
    env.DB.prepare('DELETE FROM instructor_tickets WHERE ticket IN (SELECT ticket FROM instructor_tickets WHERE expires_at<? LIMIT ?)').bind(unix,rows),
    env.DB.prepare('DELETE FROM deep_link_contexts WHERE challenge IN (SELECT challenge FROM deep_link_contexts WHERE expires_at<? LIMIT ?)').bind(unix,rows),
    env.DB.prepare('DELETE FROM live_code_challenges WHERE ticket IN (SELECT ticket FROM live_code_challenges WHERE expires_at<? LIMIT ?)').bind(unix,rows)
  ]);

  if(env.RETENTION_ENABLED==='1'){
    const launchDays=days('RETENTION_LAUNCH_DAYS',env.RETENTION_LAUNCH_DAYS,30);
    const identityDays=days('RETENTION_IDENTITY_DAYS',env.RETENTION_IDENTITY_DAYS,launchDays);
    const auditDays=days('RETENTION_AUDIT_DAYS',env.RETENTION_AUDIT_DAYS,identityDays);
    const launchCutoff=cutoff(now,launchDays);
    const identityCutoff=cutoff(now,identityDays);
    const auditCutoff=cutoff(now,auditDays);
    const oldestLaunches='SELECT id FROM launches WHERE event_time<? ORDER BY event_time,id LIMIT ?';
    // Attempt records follow the same institution-approved retention period
    // as successful launches, including blocked single-use attempts.
    await stage('launches',()=>[
      env.DB.prepare('DELETE FROM launch_attempts WHERE attempt_id IN (SELECT attempt_id FROM launch_attempts WHERE attempted_at<? ORDER BY attempted_at,attempt_id LIMIT ?)').bind(launchCutoff,rows),
      env.DB.prepare('DELETE FROM live_code_attempts WHERE id IN (SELECT id FROM live_code_attempts WHERE attempted_at<? ORDER BY attempted_at,id LIMIT ?)').bind(launchCutoff,rows),
      env.DB.prepare('DELETE FROM arrival_events WHERE launch_id IN ('+oldestLaunches+')').bind(launchCutoff,rows),
      env.DB.prepare('DELETE FROM launches WHERE id IN ('+oldestLaunches+')').bind(launchCutoff,rows)
    ]);
    // Expire closed live cohorts that no launch or code attempt still refers to,
    // with their membership and challenge records. Retention never closes a
    // cohort still in use merely because its creation date is old.
    const oldSessions=`SELECT id FROM live_sessions WHERE created_at<? AND state='closed' AND
      NOT EXISTS (SELECT 1 FROM launches WHERE live_session_id=live_sessions.id) AND
      NOT EXISTS (SELECT 1 FROM live_code_attempts WHERE session_id=live_sessions.id)`;
    await stage('live_sessions',()=>[
      env.DB.prepare('DELETE FROM live_admissions WHERE rowid IN (SELECT rowid FROM live_admissions WHERE session_id IN ('+oldSessions+') LIMIT ?)').bind(identityCutoff,rows),
      env.DB.prepare('DELETE FROM live_code_challenges WHERE rowid IN (SELECT rowid FROM live_code_challenges WHERE session_id IN ('+oldSessions+') LIMIT ?)').bind(identityCutoff,rows),
      env.DB.prepare('DELETE FROM live_sessions WHERE id IN ('+oldSessions+` AND
        NOT EXISTS (SELECT 1 FROM live_admissions WHERE session_id=live_sessions.id) AND
        NOT EXISTS (SELECT 1 FROM live_code_challenges WHERE session_id=live_sessions.id) LIMIT ?)`).bind(identityCutoff,rows)
    ]);
    // Once old launches and attempts have aged out, remove orphaned activity
    // generations unless a retained launch or click attempt still references one.
    await stage('generations',()=>[
      env.DB.prepare(`DELETE FROM link_generations WHERE generation_id IN (
        SELECT g.generation_id FROM link_generations g
        WHERE g.created_at<? AND
        NOT EXISTS (SELECT 1 FROM launches l WHERE l.generation_id=g.generation_id) AND
        NOT EXISTS (SELECT 1 FROM launch_attempts a WHERE a.generation_id=g.generation_id)
        ORDER BY g.created_at,g.generation_id LIMIT ?)`).bind(identityCutoff,rows)
    ]);
    // Delete the protected identity data only when the student has no remaining
    // launch in any of their recorded identifier scopes in this course.
    const oldestIdentities='SELECT i.deployment_id,i.course_id,i.user_id FROM identities i '+
      'WHERE i.last_seen<? AND NOT EXISTS (SELECT 1 FROM launches l WHERE l.deployment_id=i.deployment_id '+
      'AND l.course_id=i.course_id AND EXISTS (SELECT 1 FROM identity_codes c '+
      'WHERE c.deployment_id=i.deployment_id AND c.course_id=i.course_id AND c.user_id=i.user_id '+
      'AND c.user_code=l.user_code)) '+
      'ORDER BY i.last_seen,i.user_id,i.deployment_id,i.course_id LIMIT ?';
    await stage('identities',()=>[
      env.DB.prepare('DELETE FROM section_memberships WHERE (deployment_id,course_id,user_id) IN ('+oldestIdentities+')').bind(identityCutoff,rows),
      env.DB.prepare('DELETE FROM identity_codes WHERE (deployment_id,course_id,user_id) IN ('+oldestIdentities+')').bind(identityCutoff,rows),
      env.DB.prepare('DELETE FROM identities WHERE (deployment_id,course_id,user_id) IN ('+oldestIdentities+')').bind(identityCutoff,rows)
    ]);
    // Canvas sections are saved before a launch is accepted, so a refused launch
    // can leave a student's Canvas ID here with no identity record beside it.
    // The next launch asks Canvas again, so nothing is lost by removing these.
    await stage('unmatched_sections',()=>[
      env.DB.prepare(`DELETE FROM section_memberships WHERE rowid IN (SELECT m.rowid FROM section_memberships m
        WHERE m.source='canvas' AND NOT EXISTS (SELECT 1 FROM identities i WHERE i.deployment_id=m.deployment_id
        AND i.course_id=m.course_id AND i.user_id=m.user_id) LIMIT ?)`).bind(rows)
    ]);
    await stage('instructors',()=>[
      env.DB.prepare('DELETE FROM instructors WHERE rowid IN (SELECT rowid FROM instructors WHERE last_verified_at<? LIMIT ?)').bind(identityCutoff,rows)
    ]);
    await stage('audit',()=>[
      env.DB.prepare('DELETE FROM audit_events WHERE id IN (SELECT id FROM audit_events WHERE time<? ORDER BY time,id LIMIT ?)').bind(auditCutoff,rows)
    ]);
  }
  console.log(JSON.stringify({event:'retention',...report,failed}));
  if(failed.length)throw new Error('Retention stages failed: '+failed.join(', '));
  return report;
}
