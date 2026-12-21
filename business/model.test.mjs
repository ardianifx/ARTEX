import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, importFindings, selectFindings, summarize, buildDeliverable, reportText } from './model.mjs';
const header='ID,Name,Class,Severity,Status,Report Stage,Task,Found At,Summary,Traffic Evidence Count,Traffic Evidence IDs';
const fixture='\uFEFF'+header+'\r\n1,"Finding, one",Config,HIGH,pending,done,Internal task,2026-01-01,"private ""token""\nwith newline",2,"10,11"\r\n2,Duplicate,Config,critical,false_positive,done,Private,2026-01-01,Do not export,0,\r\n3,Unknown,Config,unrated,fixed,done,Private,2026-01-01,Secret details,0,';
test('ARTEX CSV: BOM, CRLF, comma, quotes and embedded newline',()=>{
 const x=importFindings(fixture);assert.equal(x[0].name,'Finding, one');assert.equal(x[0].sourceSummary,'private "token"\nwith newline');assert.equal(x[0].severity,'high');assert.equal(x[2].severity,'other');
});
test('Rejects invalid and duplicate inputs',()=>{
 assert.throws(()=>parseCSV('"open'));assert.throws(()=>parseCSV('"x"wrong'));assert.throws(()=>importFindings('a,b\n1,2'));assert.throws(()=>importFindings(header+'\n1,x,c,low,pending,none,t,d,s,0,\n1,z,c,low,pending,none,t,d,s,0,'));assert.throws(()=>importFindings(header+'\n1,2,3'));
});
test('Counts exclude invalidated findings; filters and sorts correctly',()=>{
 const x=importFindings(fixture);assert.equal(summarize(x).excluded,1);assert.equal(summarize(x).priority,1);assert.equal(selectFindings(x,'high','finding').length,1);
});
test('Report fails closed unless authorization and manually approved safe fields are present',()=>{
 const x=importFindings(fixture), meta={client:'Client',scope:'Scope',authorized:true};
 assert.throws(()=>buildDeliverable(meta,x));Object.assign(x[0],{reviewed:true,customerTitle:'Access review',recommendation:'Review roles',owner:'IT'});
 Object.assign(x[1],{reviewed:true,customerTitle:'Excluded',recommendation:'Do not export'});
 assert.throws(()=>buildDeliverable({...meta,authorized:false},x));
 const r=reportText(buildDeliverable(meta,x));assert.match(r,/Access review/);assert.doesNotMatch(r,/private|token|Finding, one|Internal task|Excluded|Do not export/);
 assert.match(reportText(buildDeliverable({...meta,sample:true},x)),/^DEMONSTRATION ONLY/);
});
