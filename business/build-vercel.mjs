// SPDX-License-Identifier: AGPL-3.0-only
// Build a static, fictional-data preview only. Never copy the pilot server or database.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const output=path.join(root,'dist');
const replace=(source,from,to)=>{
  if(!source.includes(from))throw new Error('Preview source changed: '+from);
  return source.replace(from,to);
};
await fs.rm(output,{recursive:true,force:true});
await fs.mkdir(output,{recursive:true});
let html=await fs.readFile(path.join(root,'index.html'),'utf8');
html=replace(html,'<title>ARTEX Business | Security workspace</title>','<title>ARTEX Business | Interactive public demo</title>');
html=replace(html,'SECURITY OPERATIONS / BUSINESS WORKSPACE','ARTEX BUSINESS / INTERACTIVE DEMO');
html=replace(html,'Turn ARTEX assessment results into a clear plan for your client.','Explore a fictional security assessment and see how an analyst prepares a remediation plan.');
html=replace(html,'Local workspace <small>Data stays in this tab</small>','Public demo <small>No accounts, live scans or customer data</small>');
html=replace(html,'<div id="notice" role="status" aria-live="polite" class="notice" hidden></div>','<div class="notice">Public preview · Fictional examples only. Do not enter confidential information. No live scanning, sign-in, billing or data collection.</div><div id="notice" role="status" aria-live="polite" class="notice" hidden></div>');
html=replace(html,'<h2>Import ARTEX findings</h2><p>Use the Findings page → Export → CSV.</p>','<h2>Example findings</h2><p>Explore fictional data in this public demo.</p>');
html=replace(html,'<label class="drop" for="file"><span>↑</span><strong>Choose CSV export</strong><small>Up to 2 MB • 2,000 findings</small></label>','<div class="drop"><span>✓</span><strong>Sample assessment</strong><small>Demonstration results only</small></div>');
html=replace(html,'<input id="file" type="file" accept=".csv,text/csv" class="sr-only">','<input id="file" type="file" accept=".csv,text/csv" class="sr-only" disabled hidden>');
html=replace(html,'No scanning, network requests or raw traffic ingestion. Review source summaries privately before preparing a customer-safe report.','The live ARTEX analyst system is not connected to this demo.');
html=replace(html,'No file loaded. Existing results are replaced by an import.','Load the demonstration to explore sample findings.');
html=replace(html,'<button id="package" class="secondary" disabled>Export review package (.json)</button>','<button id="package" class="secondary" disabled hidden>Export review package (.json)</button>');
await fs.writeFile(path.join(output,'index.html'),html);
// The source workspace supports imports; the public bundle cannot load real files or export review packages.
let app=await fs.readFile(path.join(root,'app.mjs'),'utf8');
const fileStart=app.indexOf("$('file').addEventListener('change'");
const demoStart=app.indexOf("$('demo').addEventListener('click'");
if(fileStart<0||demoStart<=fileStart)throw new Error('Cannot remove real-file import handler');
app=app.slice(0,fileStart)+app.slice(demoStart);
const packageStart=app.indexOf("$('package').addEventListener('click'");
const printStart=app.indexOf("$('print').addEventListener");
if(packageStart<0||printStart<=packageStart)throw new Error('Cannot remove review-package export handler');
app=app.slice(0,packageStart)+app.slice(printStart);
app=app.replace("state.source||'No file loaded. Existing results are replaced by an import.'","state.source||'Load the demonstration to explore sample findings.'");
app+="\n$('demo').click();\n";
await fs.writeFile(path.join(output,'app.mjs'),app);
for(const name of ['model.mjs','styles.css'])await fs.copyFile(path.join(root,name),path.join(output,name));
console.log('Built Vercel preview:',(await fs.readdir(output)).sort().join(', '));
