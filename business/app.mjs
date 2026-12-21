// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_BYTES, LEVELS, importFindings, selectFindings, summarize, buildDeliverable, reportText, isShareable } from './model.mjs';
const $=id=>document.getElementById(id);
const el=(tag,klass,text)=>{const node=document.createElement(tag);if(klass)node.className=klass;if(text!==undefined)node.textContent=text;return node;};
const state={items:[],sample:false,source:'',active:null};
const demoCSV='ID,Name,Class,Severity,Status,Report Stage,Task,Found At,Summary,Traffic Evidence Count,Traffic Evidence IDs\n1,Outdated access review,Access management,high,pending,none,Demo,2026-01-01,Example only: unused privileges require review.,0,\n2,Backup restoration not documented,Recovery planning,medium,pending,none,Demo,2026-01-01,Example only: recovery procedures are not recorded.,0,\n3,Security contact missing,Governance,low,pending,none,Demo,2026-01-01,Example only: incident contact is not published internally.,0,\n4,Duplicate item,Governance,medium,duplicate,none,Demo,2026-01-01,Duplicate example.,0,';
function notify(message,error=false){const node=$('notice');node.hidden=!message;node.textContent=message;node.classList.toggle('error',error);}
function metadata(){return {client:$('client').value,scope:$('scope').value,authorized:$('authorized').checked,sample:state.sample};}
function renderReport(){
  let text,ready=false;
  try{text=reportText(buildDeliverable(metadata(),state.items));ready=true;}
  catch(e){text=e.message;}
  $('report-preview').textContent=text;
  $('download').disabled=!ready;$('print').disabled=!ready;$('package').disabled=!ready || state.sample;
}
function render(){
  const stats=summarize(state.items);
  for(const id of ['total','priority','reviewed','excluded']) $(id).textContent=stats[id];
  $('source').textContent=state.source||'No file loaded. Existing results are replaced by an import.';
  $('distribution').replaceChildren(...LEVELS.map(level=>{
    const box=el('div','severity-box');box.append(el('span',level,level[0].toUpperCase()+level.slice(1)),el('strong','',stats.counts[level]));return box;
  }));
  const filtered=selectFindings(state.items,$('severity').value,$('query').value);
  const nodes=filtered.map(item=>{
    const row=el('div','finding');
    const name=el('div','name',item.name);
    name.append(el('div','sub',[item.classification,'Source status: '+item.sourceStatus].filter(Boolean).join(' · ')));
    const status=item.excluded?'Excluded':isShareable(item)?'Ready to share':item.recommendation?'Draft':'Needs review';
    const btn=el('button','secondary',item.excluded?'View':'Review');btn.type='button';btn.addEventListener('click',()=>openDetail(item));
    row.append(el('div','pill '+item.severity,item.severity),name,el('div','state',status),btn);return row;
  });
  $('finding-list').replaceChildren(...(nodes.length?nodes:[el('div','empty',state.items.length?'No findings match this filter.':'Import an ARTEX CSV to start your remediation workspace.')]));
  renderReport();
}
function openDetail(item){
  state.active=item;
  $('source-detail').textContent=['PRIVATE SOURCE INFORMATION',item.name,'Severity: '+item.severity+' • '+item.sourceStatus,item.sourceSummary||'No source summary supplied.',item.excluded?'Excluded row: cannot be shared.':'Imported source information is not independently verified.'].join('\n\n');
  $('safe-title').value=item.customerTitle;$('recommendation').value=item.recommendation;$('owner').value=item.owner;$('progress').value=item.progress;$('reviewed-check').checked=item.reviewed;
  for(const id of ['safe-title','recommendation','owner','progress','reviewed-check','save']) $(id).disabled=item.excluded;
  $('detail-error').textContent='';$('detail').showModal();
}
$('save').addEventListener('click',()=>{
  const item=state.active;if(!item||item.excluded)return;
  const title=$('safe-title').value.trim(),recommendation=$('recommendation').value.trim(),reviewed=$('reviewed-check').checked;
  if(reviewed&&(!title||!recommendation)){$('detail-error').textContent='Add a customer-safe title and recommendation before approving.';return;}
  Object.assign(item,{customerTitle:title,recommendation,owner:$('owner').value.trim(),progress:$('progress').value,reviewed});
  $('detail').close();render();notify(reviewed?'Review saved. Preview the selected client report.':'Draft saved.');
});
$('detail-form').addEventListener('submit',event=>{event.preventDefault();if(event.submitter?.value==='cancel')$('detail').close();});
function reset(){
  state.items=[];state.sample=false;state.source='';state.active=null;$('client').value='';$('scope').value='';$('authorized').checked=false;$('query').value='';$('severity').value='all';$('file').value='';
}
function confirmReplace(){return !state.items.length||window.confirm('Replace all findings and discard current reviews?');}
$('file').addEventListener('change',async e=>{
  const f=e.target.files?.[0];if(!f)return;
  try{
    if(f.size>MAX_BYTES)throw new Error('File is too large. Maximum 2 MB.');
    const items=importFindings(await f.text());
    if(!confirmReplace())return;
    reset();state.items=items;state.source=f.name+' · '+items.length+' imported';render();notify('CSV imported. Verify the source assessment and review each selected finding.');
  }catch(error){notify(error.message,true);}finally{$('file').value='';}
});
$('demo').addEventListener('click',()=>{
  if(!confirmReplace())return;reset();state.items=importFindings(demoCSV);state.sample=true;state.source='Demonstration data — not actual findings';
  $('client').value='Example organization';$('scope').value='Fictional security assessment';$('authorized').checked=true;
  Object.assign(state.items[0],{customerTitle:'Review inactive access privileges',recommendation:'Audit user roles and remove unnecessary access using the approved access review process.',owner:'IT security',progress:'Open',reviewed:true});
  render();notify('Demonstration loaded. All values are fictional; exported reports will be labeled DEMONSTRATION.');
});
$('clear').addEventListener('click',()=>{if(!confirmReplace())return;reset();render();notify('Workspace cleared. No assessment data is stored by this application.');});
for(const id of ['client','scope','authorized']) $(id).addEventListener('input',renderReport);
for(const id of ['query','severity']) $(id).addEventListener('input',render);
$('download').addEventListener('click',()=>{
  try{const report=reportText(buildDeliverable(metadata(),state.items)),url=URL.createObjectURL(new Blob([report],{type:'text/plain;charset=utf-8'}));
    const link=el('a');link.href=url;link.download=state.sample?'artex-demo-action-plan.txt':'artex-client-action-plan.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(error){notify(error.message,true);}
});
$('package').addEventListener('click',()=>{
  try {
    if(state.sample)throw new Error('Demonstration packages cannot be shared.');
    const report=buildDeliverable(metadata(),state.items);
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link=el('a');link.href=url;link.download='artex-reviewed-action-plan.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(error){notify(error.message,true);}
});
$('print').addEventListener('click',()=>{try{buildDeliverable(metadata(),state.items);window.print();}catch(error){notify(error.message,true);}});
for (const nav of document.querySelectorAll('nav a')) nav.addEventListener('click',()=>{for (const item of document.querySelectorAll('nav a'))item.classList.remove('active');nav.classList.add('active');});
render();
