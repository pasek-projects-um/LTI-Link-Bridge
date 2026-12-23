/**
 * Turn an instructor's From/Until filter into the exact form that timestamps
 * are stored in (UTC, milliseconds), because the database compares them as text.
 * A date alone covers that whole UTC day. Returns null when it isn't a date.
 */
export function normalizeBound(raw:string,edge:'since'|'until'):string|null {
  const value=raw.trim();
  if(!value)return '';
  const match=/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/i.exec(value);
  if(!match)return null;
  const [,day,clock,seconds,fraction,zone]=match;
  const end=edge==='until';
  // The end of a range includes the whole day, minute or second that was named.
  const time=clock
    ? clock+':'+(seconds??(end?'59':'00'))+(fraction??(end?'.999':'.000'))
    : end?'23:59:59.999':'00:00:00.000';
  const parsed=new Date(day+'T'+time+(zone?.toUpperCase()??'Z'));
  if(Number.isNaN(parsed.getTime()))return null;
  // Date silently rolls 2026-02-30 over to March; that is a typo, not a date.
  if(new Date(day+'T00:00:00.000Z').toISOString().slice(0,10)!==day)return null;
  return parsed.toISOString();
}
