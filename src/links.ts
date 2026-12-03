export interface ForwardOptions {
  user?: string;
  course?: string;
  section?: string;
  link?: string;
  launch?: string;
  generation?: string;
  live_session?: string;
  participation?: string;
}
export const DEFAULT_PARAMS = ['user','course','section','link','launch','generation','live_session','participation'] as const;
const PARAM_PATTERN=/^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
export type OutboundName = typeof DEFAULT_PARAMS[number];

/** Preserve all defaults for old links and reject ambiguous URL field names. */
export function validateForwardNames(names:Partial<Record<OutboundName,string>> = {}):Partial<Record<OutboundName,string>> {
  if(Object.keys(names).some(k=>!(DEFAULT_PARAMS as readonly string[]).includes(k)))
    throw new Error('Unknown outbound field name');
  const values=DEFAULT_PARAMS.map(k=>names[k]??k);
  if(values.some(k=>!PARAM_PATTERN.test(k)))throw new Error('Destination field names need 1–40 letters, digits, underscores, or hyphens, starting with a letter');
  if(new Set(values).size!==values.length)throw new Error('Destination field names must be distinct');
  for(let i=0;i<DEFAULT_PARAMS.length;i++){
    if(values[i]!==DEFAULT_PARAMS[i] && (DEFAULT_PARAMS as readonly string[]).includes(values[i]))
      throw new Error('Destination field name conflicts with a reserved bridge field');
  }
  return names;
}
/** Fixed fields are deliberately limited; they must not override bridge IDs. */
export function validateFixedParams(fixed:Record<string,string>,names:Partial<Record<OutboundName,string>> = {}):Record<string,string> {
  validateForwardNames(names);
  if(Object.keys(fixed).length>12)throw new Error('No more than 12 fixed fields are allowed');
  const reserved=new Set<string>([...DEFAULT_PARAMS,...DEFAULT_PARAMS.map(k=>names[k]??k)]);
  for(const [key,value] of Object.entries(fixed)){
    if(!PARAM_PATTERN.test(key)||reserved.has(key))throw new Error('Fixed field name is invalid or reserved: '+key);
    if(typeof value!=='string'||value.length>200||/[\r\n]/.test(value))throw new Error('Fixed field value must be at most 200 characters on one line');
  }
  return fixed;
}
/** Instructor form syntax: one literal name=value pair on each line. */
export function parseFixedParameters(raw:string):Record<string,string> {
  if(raw.length>3000)throw new Error('Fixed parameter configuration is too long');
  const pairs:Record<string,string>=Object.create(null);
  for(const row of raw.split(/\r?\n/)){
    if(!row.trim())continue;
    const pos=row.indexOf('=');
    if(pos<1)throw new Error('Fixed fields must use name=value on each line');
    const key=row.slice(0,pos).trim(),value=row.slice(pos+1).trim();
    if(Object.hasOwn(pairs,key))throw new Error('Duplicate fixed field: '+key);
    pairs[key]=value;
  }
  return pairs;
}

export function buildDestination(destination: string, options: ForwardOptions, names: Partial<Record<keyof ForwardOptions,string>> = {}, fixed: Record<string,string> = {}): string {
  const url = new URL(destination);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) {
    throw new Error('Destination must be HTTPS');
  }
  if (url.username || url.password) throw new Error('Credentials in destination URL are forbidden');
  validateForwardNames(names);
  validateFixedParams(fixed,names);
  const configuredNames = DEFAULT_PARAMS.map(param => names[param] ?? param);
  // Remove both default and customized parameter names. Otherwise an activity
  // could receive spoofed or stale identifiers from its preconfigured URL.
  for(const name of new Set([...DEFAULT_PARAMS,...configuredNames]))url.searchParams.delete(name);
  for(const [key,value] of Object.entries(fixed))url.searchParams.set(key,value);
  for(const param of DEFAULT_PARAMS){
    const value=options[param];
    if(value)url.searchParams.set(names[param] ?? param,value);
  }
  return url.toString();
}
export function allowedDestination(destination: string, allowlist: string, localDevelopment = false): boolean {
  try {
    const u = new URL(destination);
    if (u.username || u.password) return false;
    if (u.protocol !== 'https:' && !(localDevelopment && u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))) return false;
    if (['localhost','127.0.0.1','[::1]'].includes(u.hostname) && !localDevelopment) return false;
    // Even local targets must be explicitly allowlisted; HTTP additionally needs ENABLE_LOCAL_HTTP.
    const allowed = allowlist.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
    return allowed.includes(u.hostname.toLowerCase());
  } catch { return false; }
}
export function escapeHtml(input: unknown): string { return String(input ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!)); }
