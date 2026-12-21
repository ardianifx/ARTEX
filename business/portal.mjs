// SPDX-License-Identifier: AGPL-3.0-only
const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls||'';if(text!==undefined)n.textContent=text;return n;};
let user=null,plans={},mode='login',active=null,reportToDownload='',packageData=null,mutating=false;
const notify=(message='',error=false)=>{$('notice').hidden=!message;$('notice').textContent=message;$('notice').classList.toggle('error',error);for(const node of document.querySelectorAll('.dialog-error')){node.hidden=!error||!node.closest('dialog')?.open;node.textContent=error?message:'';}};
async function api(path,data){
 const options={credentials:'same-origin',headers:{'Accept':'application/json'}};
 if(data!==undefined)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-Artex-Request':'1'},body:JSON.stringify(data)});
 const response=await fetch('/api/'+path,options);const result=await response.json();
 if(!response.ok)throw new Error(result.error||'Request failed.');
 return result;
}
function switchMode(newMode){
 mode=newMode;const register=mode==='register';
 $('organization-field').hidden=!register;$('organization').required=register;
 $('password').autocomplete=register?'new-password':'current-password';$('auth-submit').textContent=register?'Create account':'Sign in';
 for(const [id,selected] of [['login-tab',!register],['register-tab',register]]){$(id).classList.toggle('secondary',!selected);$(id).setAttribute('aria-pressed',String(selected));}
}
function buildPlans(){
 $('plan-options').replaceChildren(...Object.entries(plans).map(([key,label],i)=>{
  const wrap=el('label','plan-option'); const input=el('input'); input.type='radio';input.name='plan';input.value=key;input.checked=i===0;input.setAttribute('form','request-form');wrap.append(input,el('span','',label));return wrap;
 }));
}
function showUser(next){
 user=next;const analyst=user?.role==='analyst';
 $('auth').hidden=!!user;$('dashboard').hidden=!user;$('logout').hidden=!user;$('requests-nav').hidden=!user;$('customer-request').hidden=!user||analyst;$('workspace-link').hidden=!analyst;
 if(user){$('greeting').textContent=analyst?'Analyst operations':user.organization;$('role-note').textContent=analyst?'Verify written authorization and share redacted, reviewed reports.':'Manage your security review enquiries.';$('requests-title').textContent=analyst?'Customer enquiries':'Your engagements';$('requests-subtitle').textContent=analyst?'No testing is launched by an approval.':'Track enquiries and view published remediation plans.';buildPlans();}
 else{$('request-list').replaceChildren();active=null;packageData=null;reportToDownload='';for(const id of ['review-dialog','publish-dialog','report-dialog'])if($(id).open)$(id).close();$('report-content').textContent='';$('package-preview').textContent='';}
}
const action=(label,callback)=>{const b=el('button','secondary',label);b.type='button';b.addEventListener('click',callback);return b;};
function reportText(report){
 return ['ARTEX BUSINESS | SECURITY ACTION PLAN','Client: '+report.client,'Authorized scope: '+report.scope,'Published: '+new Date(report.preparedAt*1000).toISOString().slice(0,10),'','Selected, analyst-reviewed remediation actions. This does not independently verify the findings, certify security, or imply complete coverage.','',...report.entries.flatMap((item,i)=>[(i+1)+'. '+item.title,'Priority: '+item.severity.toUpperCase(),'Action: '+item.action,'Owner: '+(item.owner||'Unassigned'),'Progress: '+item.progress,''])].join('\n');
}
function showReport(report){reportToDownload=reportText(report);$('report-content').textContent=reportToDownload;$('report-dialog').showModal();}
function openReview(request){active=request;$('review-form').reset();notify();$('review-scope').textContent=request.organization+'\n'+request.scope;$('review-dialog').showModal();}
function openPublish(request){
 active=request;packageData=null;$('publish-form').reset();notify();$('package-preview').textContent='';$('package-preview').hidden=true;$('publish-scope').textContent=request.organization+'\n'+request.scope;$('publish-dialog').showModal();
}
async function refresh(){
 if(!user)return;
 try{const data=await api('requests');const analyst=user.role==='analyst';
 $('request-list').replaceChildren(...(data.requests.length?data.requests.map(request=>{
   const row=el('div','request-row'),info=el('div',''),actions=el('div','request-actions');
   info.append(el('h3','',analyst?request.organization:plans[request.plan]||request.plan),el('p','',request.scope),el('p','',(analyst?(plans[request.plan]||request.plan)+' · ':'')+'Requested '+new Date(request.created*1000).toLocaleDateString()));
   if(analyst&&request.authorization_ref)info.append(el('p','','Authorization reference: '+request.authorization_ref));
   actions.append(el('span','status-label '+request.status,request.status));
   if(analyst&&request.status==='pending')actions.append(action('Review',()=>openReview(request)));
   if(analyst&&request.status==='approved')actions.append(action('Publish report',()=>openPublish(request)));
   if(!analyst&&['pending','approved'].includes(request.status))actions.append(action('Withdraw',async()=>{if(!confirm('Withdraw this request?'))return;await mutate('requests/'+request.id+'/withdraw',{},'Request withdrawn.');}));
   if(request.report)actions.append(action('View action plan',()=>showReport(request.report)));
   row.append(info,actions);return row;
 }):[el('div','empty',analyst?'No customer enquiries yet.':'No enquiries yet. Submit a service request to get started.')]));
 }catch(error){notify(error.message,true);}
}
async function mutate(path,data,message){
 if(mutating)return false;mutating=true;
 try{await api(path,data);notify(message);await refresh();return true;}catch(error){notify(error.message,true);return false;}finally{mutating=false;}
}
$('login-tab').addEventListener('click',()=>switchMode('login'));$('register-tab').addEventListener('click',()=>switchMode('register'));
$('auth-form').addEventListener('submit',async event=>{
 event.preventDefault();$('auth-submit').disabled=true;
 try{const value={email:$('email').value,password:$('password').value};if(mode==='register')value.organization=$('organization').value;
 const account=await api(mode,value);$('auth-form').reset();showUser(account);notify('');await refresh();
 }catch(error){notify(error.message,true);}finally{$('auth-submit').disabled=false;}
});
$('logout').addEventListener('click',async()=>{try{await api('logout',{});showUser(null);notify('Signed out.');}catch(error){notify(error.message,true);}});
$('refresh').addEventListener('click',refresh);
$('request-form').addEventListener('submit',async event=>{
 event.preventDefault();const plan=document.querySelector('input[name=plan]:checked')?.value;
 if(await mutate('requests',{scope:$('scope').value,plan,attested:$('attested').checked},'Enquiry submitted for manual review.')){$('request-form').reset();buildPlans();}
});
$('review-form').addEventListener('submit',async event=>{
 event.preventDefault();if(!active)return;
 if(await mutate('requests/'+active.id+'/review',{decision:'approved',reference:$('reference').value,verified:$('verified').checked},'Authorization review recorded.'))$('review-dialog').close();
});
$('decline').addEventListener('click',async()=>{if(active&&await mutate('requests/'+active.id+'/review',{decision:'declined'},'Enquiry declined.'))$('review-dialog').close();});
$('package-file').addEventListener('change',async()=>{
 packageData=null;$('package-preview').hidden=true;const file=$('package-file').files?.[0];if(!file)return;
 try{if(file.size>300000)throw new Error('Review package too large.');const candidate=JSON.parse(await file.text());
 if(!candidate||candidate.sample!==false||candidate.client!==active?.organization||candidate.scope!==active?.scope||!Array.isArray(candidate.entries)||!candidate.entries.length||candidate.entries.length>100)throw new Error('Choose a valid non-demo review package for the exact approved client and scope.');
 packageData=candidate;$('package-preview').textContent=JSON.stringify(candidate.entries,null,2);$('package-preview').hidden=false;
 }catch(error){notify(error.message,true);$('package-file').value='';}
});
$('publish-form').addEventListener('submit',async event=>{
 event.preventDefault();if(!active||!packageData){notify('Choose a valid review package.',true);return;}
 if(await mutate('requests/'+active.id+'/publish',{redacted:$('redacted').checked,report:packageData},'Report published to the customer account.')){$('publish-dialog').close();packageData=null;$('package-preview').textContent='';$('publish-form').reset();}
});
for(const btn of document.querySelectorAll('[data-close]'))btn.addEventListener('click',()=>$(btn.dataset.close).close());
$('save-report').addEventListener('click',()=>{
 const url=URL.createObjectURL(new Blob([reportToDownload],{type:'text/plain;charset=utf-8'}));
 const a=el('a');a.href=url;a.download='artex-action-plan.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
(async()=>{try{const result=await api('session');plans=result.plans;showUser(result.user);await refresh();}catch(error){notify(error.message,true);$('auth-submit').disabled=true;}})();
