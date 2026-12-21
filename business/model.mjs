// SPDX-License-Identifier: AGPL-3.0-only
export const LEVELS = ['critical','high','medium','low','other'];
export const MAX_BYTES = 2_000_000;
const REQUIRED = ['ID','Name','Class','Severity','Status','Report Stage','Task','Found At','Summary','Traffic Evidence Count','Traffic Evidence IDs'];
const EXCLUDED = new Set(['false positive','false_positive','false-positive','duplicate','ignored']);
const KNOWN = new Set(['critical','high','medium','low']);
const clip = (value, max) => String(value ?? '').trim().slice(0,max);
export function parseCSV(input) {
  if (typeof input !== 'string' || input.length > MAX_BYTES) throw new Error('File is too large. Maximum 2 MB.');
  const s = input.replace(/^\uFEFF/,'');
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  const pushField = () => { row.push(field); field = ''; closed = false; };
  const pushRow = () => { pushField(); if (row.some(v=>v.trim())) rows.push(row); row=[]; };
  for (let i=0;i<s.length;i++) {
    const ch=s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i+1] === '"') { field += '"'; i++; }
        else { quoted=false; closed=true; }
      } else field+=ch;
      continue;
    }
    if (closed && ch!==',' && ch!=='\n' && ch!=='\r') throw new Error('Malformed CSV: unexpected text after a quoted field.');
    if (ch === '"') {
      if (field || closed) throw new Error('Malformed CSV: unexpected quote.');
      quoted = true;
    } else if(ch===',') pushField();
    else if(ch==='\n'||ch==='\r') { pushRow(); if(ch==='\r'&&s[i+1]==='\n') i++; }
    else field+=ch;
  }
  if(quoted) throw new Error('Malformed CSV: unclosed quoted field.');
  if(row.length || field || closed) pushRow();
  return rows;
}
export function importFindings(input) {
  const rows=parseCSV(input);
  if(!rows.length) throw new Error('Empty CSV.');
  const headers=rows.shift().map(v=>v.trim());
  if (new Set(headers).size!==headers.length || !REQUIRED.every(k=>headers.includes(k))) throw new Error('Choose an ARTEX Findings CSV export (not a task archive).');
  if (rows.length>2000) throw new Error('Maximum 2,000 findings per workspace.');
  const index=Object.fromEntries(headers.map((key, i)=>[key,i]));
  const ids=new Set();
  return rows.map((row,i)=>{
    if(row.length!==headers.length) throw new Error('Column count mismatch in row '+(i+2)+'.');
    const get=(k,max=240)=>clip(row[index[k]],max);
    const id=get('ID');
    if(!id||ids.has(id)||!get('Name')) throw new Error('Missing or duplicate ID/name in row '+(i+2)+'.');
    ids.add(id);
    const severity=get('Severity').toLowerCase(), status=get('Status')||'unspecified';
    return {id,name:get('Name'),classification:get('Class'),severity:KNOWN.has(severity)?severity:'other',
      sourceStatus:status,stage:get('Report Stage'),sourceSummary:get('Summary',3000),
      task:get('Task'),foundAt:get('Found At'),excluded:EXCLUDED.has(status.toLowerCase()),
      reviewed:false,customerTitle:'',recommendation:'',owner:'',progress:'Open'};
  });
}
export function selectFindings(items, severity='all', query='') {
  const q=query.toLowerCase().trim();
  return items.filter(x=>(severity==='all'||x.severity===severity)&&(!q||[x.name,x.classification,x.sourceStatus,x.recommendation,x.owner].some(s=>s.toLowerCase().includes(q))))
    .sort((a,b)=> LEVELS.indexOf(a.severity)-LEVELS.indexOf(b.severity));
}
export function summarize(items) {
  const active=items.filter(x=>!x.excluded);
  return {total:items.length,excluded:items.length-active.length,priority:active.filter(x=>['critical','high'].includes(x.severity)).length,
    reviewed:active.filter(isShareable).length,
    counts: Object.fromEntries(LEVELS.map(level=>[level,active.filter(x=>x.severity===level).length]))};
}
export function isShareable(x) {
  return !x.excluded && x.reviewed && !!x.customerTitle.trim() && !!x.recommendation.trim();
}
export function buildDeliverable(meta,items) {
  const client=clip(meta.client,120), scope=clip(meta.scope,500);
  if(!client || !scope || !meta.authorized) throw new Error('Enter the client and authorized scope, and confirm authorization.');
  const entries=items.filter(isShareable).map(x=>({title:clip(x.customerTitle,240), severity:x.severity, action:clip(x.recommendation,1500), owner:clip(x.owner,120), progress:x.progress}));
  if(!entries.length) throw new Error('Review at least one finding and enter a customer-safe title and recommendation.');
  return {client,scope,preparedAt:new Date().toISOString(),sample:!!meta.sample,entries};
}
export function reportText(data) {
  return [
    data.sample?'DEMONSTRATION ONLY — NOT A REAL ASSESSMENT':'ARTEX BUSINESS | SECURITY ACTION PLAN',
    'Client: '+data.client, 'Authorized scope: '+data.scope, 'Prepared: '+data.preparedAt.slice(0,10), '',
    'This is a selected, analyst-reviewed remediation plan. Severity labels reflect the source assessment; this report does not independently validate findings, certify security, or imply complete coverage.', '',
    ...data.entries.flatMap((x,i)=>[String(i+1)+'. '+x.title, 'Priority: '+x.severity.toUpperCase(), 'Action: '+x.action,'Owner: '+(x.owner||'Unassigned'),'Progress: '+x.progress,''])
  ].join('\n');
}
