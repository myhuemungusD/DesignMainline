'use strict';
/* Upload any STL as the sleeve template. Heavy work (parse, weld, orientation,
   surface preparation) runs in template-worker.js; this file wires the UI. */
let customTemplate=null,customPrepWorker=null,customPrepCancel=null,customPrepSeq=0,customLoading=false;
// True while an upload or project template that should switch to the template is running; choosing another template clears it.
let customActivatePending=false;
const CUSTOM_EMBED_LIMIT=24*1024*1024;
// A new model keeps the file's own orientation (Z up, like Cura/PrusaSlicer/Bambu Studio), so the export matches the file.
const customDefaults={up:'+z',turn:0,units:'mm',autoAlign:false};

// ---------- Panel ----------
const customPanel=document.createElement('div');customPanel.id='customTemplateTools';customPanel.className='custom-template-tools';
customPanel.innerHTML=`<div class="custom-template-actions custom-template-uploads"><div class="custom-template-choice"><button class="btn btn-ghost btn-sm" id="uploadTemplateBtn" type="button">Upload STL template…</button><p class="muted-tip">STL, OBJ or 3MF. Keeps the shape.</p></div><div class="custom-template-choice"><button class="btn btn-ghost btn-sm" id="flattenStlBtn" type="button" aria-describedby="flattenStlTip" title="Makes a flat picture of a model seen from straight above. It does not load the 3D shape.">Trace model into artwork</button><p class="muted-tip" id="flattenStlTip">A flat picture of the model from above. Import STL keeps the 3D shape.</p><p class="muted-tip flatten-note" id="flattenStlNote" role="status" aria-live="polite"></p></div></div>
<input type="file" id="templateStlInput" hidden>
<div id="customTemplatePanel" hidden>
 <p class="custom-template-name" id="customTemplateInfo"></p>
 <p class="muted-tip" id="customTemplateStatus" role="status"></p>
 <p class="muted-tip custom-units-note" id="customUnitsNote" role="status" hidden><span id="customUnitsText"></span> <button class="btn btn-ghost btn-sm" id="customUnitsKeep" type="button">Keep millimetres</button></p>
 <div class="custom-orient-grid">
  <label for="customUp">Up axis</label><select id="customUp" aria-describedby="customOrientTip"><option value="+z">+Z up (as saved in the file)</option><option value="-z">−Z up (flip)</option><option value="+y">+Y up</option><option value="-y">−Y up (flip)</option><option value="+x">+X up</option><option value="-x">−X up (flip)</option><option value="auto">Auto (longest side up)</option></select>
  <label for="customTurn">Turn</label><select id="customTurn"><option value="0">0°</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select>
  <label for="customUnits">File units</label><select id="customUnits"><option value="mm">millimetres</option><option value="cm">centimetres</option><option value="in">inches</option><option value="m">metres</option></select>
 </div>
 <p class="muted-tip" id="customOrientTip">Your model stays the way the file was saved, and the export matches. If it lies on its side, pick another Up axis (OBJ files from Blender are often Y up).</p>
 <label class="check" title="Turns the model around its upright axis so its widest side points at you. The export is turned the same way."><input type="checkbox" id="customAutoAlign"><span>Face the widest side to the front</span></label>
 <label class="check" id="customRaiseRow" hidden title="This template's surface is covered in bumps or ridges. Draped over them, raised artwork would break into pieces; raised, it sits on a smooth pad just above the texture."><input type="checkbox" id="customRaise" checked><span>Lift raised designs above the surface texture</span></label>
 <div class="custom-template-actions"><button class="btn btn-ghost btn-sm" id="removeTemplateBtn" type="button">Remove template</button></div>
</div>`;
$('templateDescription').after(customPanel);
const customStyle=document.createElement('style');customStyle.textContent=`.custom-template-tools{margin-top:8px}.custom-template-actions{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}.custom-template-uploads{align-items:flex-start}.custom-template-choice{display:flex;flex-direction:column;align-items:flex-start;max-width:100%}.custom-template-choice .muted-tip{margin:2px 0 8px}.custom-orient-grid{display:grid;grid-template-columns:auto 1fr;gap:6px 8px;align-items:center;margin:8px 0}.custom-orient-grid label{font-size:12px}.custom-template-name{font-weight:600;margin:8px 0 2px;overflow-wrap:anywhere}#customTemplateStatus.error{color:var(--warning,#f5a524)}#customTemplateStatus.bad{color:var(--danger,#ff5d5d)}.flatten-note:empty{display:none}.flatten-note.bad{color:var(--danger,#ff5d5d)}.custom-units-note{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.custom-units-note[hidden]{display:none}`;document.head.appendChild(customStyle);
const customInput=$('templateStlInput');
// iPhone/iPad (Safari and the app) grey out files whose type iOS does not know, and STL/OBJ/3MF often
// have no system type, so there the picker allows any file and importTemplateFile checks it instead.
const customNav=typeof navigator!=='undefined'?navigator:{},customPickAnyFile=!!(globalThis.Capacitor?.isNativePlatform?.()||/iPad|iPhone|iPod/.test(customNav.userAgent||'')||(customNav.platform==='MacIntel'&&customNav.maxTouchPoints>1));
if(!customPickAnyFile)customInput.accept=typeof TemplateFormats!=='undefined'?TemplateFormats.ACCEPT:'.stl,.obj,.3mf';
function openTemplateUpload(){customInput.value='';customInput.click()}
// Any picked or shared file: check the extension and content, convert OBJ/3MF to STL, then the normal STL path.
async function importTemplateFile(file){
  if(!file)return;
  if(typeof exportBusy!=='undefined'&&exportBusy){quietNote('model','Wait for the export to finish, then try again.');return}
  const name=file.name||'template';
  const refuse=message=>{const text='Could not use '+name+': '+message;$('customTemplatePanel').hidden=!customTemplate;if(!customTemplate)quietNote('model',text);customRefusedAt=Date.now();customStatus(text,'bad');return null};
  if(file.size>TemplateFormats.MAX_BYTES)return refuse('the file is larger than 100 MB. Simplify it in your mesh tool first.');
  let converted;
  try{const head=new Uint8Array(await file.slice(0,Math.min(file.size,4096)).arrayBuffer());const kind=TemplateFormats.detect(head,name,file.size);
    if(kind==='stl')return loadCustomTemplateFile(file);
    converted=TemplateFormats.toSTL(await file.arrayBuffer(),name)}
  catch(error){return refuse(error.message)}
  return loadCustomTemplateFile(new File([converted.buffer],converted.name+'.stl',{type:'model/stl'}));
}
$('uploadTemplateBtn').onclick=openTemplateUpload;
$('flattenStlBtn').onclick=()=>els.stlInput&&els.stlInput.click();
// Errors are already shown in the panel and a toast by useCustomTemplateBuffer.
customInput.onchange=()=>{const file=customInput.files?.[0];if(file)importTemplateFile(file).catch(()=>{})};
const isCancelled=error=>error?.code==='CANCELLED';
// A refused file's message stays visible: background print-surface updates for the current template
// do not overwrite it for a few seconds.
let customRefusedAt=0;
function customSummaryStatus(t){if(Date.now()-customRefusedAt<10000)return;const s=customSummary(t);customStatus(s.text,s.level)}
const UNIT_WORDS={in:'inches',m:'metres',cm:'centimetres'};
function syncUnitsNote(){const t=customTemplate,row=$('customUnitsNote');if(!row)return;const on=!!(t&&t.autoUnits&&t.orientation?.units===t.autoUnits);row.hidden=!on;if(on)$('customUnitsText').textContent='This file looked like it was saved in '+UNIT_WORDS[t.autoUnits]+', so it was scaled to millimetres ('+(CustomTemplate.UNITS[t.autoUnits])+'×).'}
function customStatus(message,level=''){syncUnitsNote();const el=$('customTemplateStatus');el.textContent=message;el.classList.toggle('error',level==='warn');el.classList.toggle('bad',level==='bad')}
function customOrientationFromUI(){return CustomTemplate.normalizeOrientation({up:$('customUp').value,turn:Number($('customTurn').value),units:$('customUnits').value,autoAlign:$('customAutoAlign').checked,raiseOnTexture:$('customRaise').checked})}
function customOrientationToUI(o){$('customUp').value=o.up;$('customTurn').value=String(o.turn);$('customUnits').value=o.units;$('customAutoAlign').checked=o.autoAlign;$('customRaise').checked=o.raiseOnTexture}
function syncCustomPanel(){
  const option=$('templateChoice').querySelector('option[value="custom-stl"]');const name=customTemplate?.name;option.textContent=name?'Custom STL · '+name.slice(0,40):'Custom STL · upload…';
  $('customTemplatePanel').hidden=!customTemplate;$('customRaiseRow').hidden=!customTemplate?.preview?.texture?.textured;
  for(const id of ['customUp','customTurn','customUnits','customAutoAlign','customRaise','removeTemplateBtn','uploadTemplateBtn'])$(id).disabled=customLoading&&id!=='removeTemplateBtn'||exportBusy;
  if(customTemplate){const b=customTemplate.base.bounds,dims=[b.max[0]-b.min[0],b.max[2]-b.min[2],b.max[1]-b.min[1]].map(v=>v.toFixed(1)).join(' × ');$('customTemplateInfo').textContent=customTemplate.name+' · '+dims+' mm · '+customTemplate.report.triangles.toLocaleString()+' triangles';}
}

// ---------- Worker orchestration ----------
// Only one preparation runs at a time; starting another (or removing the template) cancels
// the previous one, whose promise rejects with code CANCELLED so callers can ignore it.
function cancelCustomPreparation(){if(customPrepCancel)customPrepCancel()}
function prepareCustomTemplate(job){
  cancelCustomPreparation();
  const id=++customPrepSeq;let worker;try{worker=new Worker('template-worker.js')}catch(error){return Promise.reject(Error('The template worker could not start. Reload and try again.'))}customPrepWorker=worker;customLoading=true;syncCustomPanel();
  return new Promise((resolve,reject)=>{
    let ready=null;
    const end=()=>{worker.terminate();if(customPrepWorker===worker){customPrepWorker=null;customPrepCancel=null;customLoading=false}syncCustomPanel()};
    customPrepCancel=()=>{end();const error=Error('Template preparation was cancelled.');error.code='CANCELLED';reject(error)};
    worker.onerror=e=>{e.preventDefault?.();end();reject(Error('The template worker stopped'+(e.message?': '+e.message:'')+'. The mesh may be too large for this browser; try a simplified STL.'))};
    // A result that cannot be received (messageerror) ends the load now instead of leaving "Loading" on screen.
    worker.onmessageerror=()=>{end();reject(Error('The template worker stopped: the result could not be read. The mesh may be too large for this browser; try a simplified STL.'))};
    worker.onmessage=({data})=>{
      if(data.id!==id)return;
      if(data.progress){if(!ready){templateStatus('Loading template: '+data.progress+'…');customStatus('Loading: '+data.progress+'…')}return}
      if(data.error){end();reject(Error(data.error));return}
      if(data.stage==='ready'){
        const source=data.source||job.source,t={key:'custom-'+Date.now()+'-'+id,name:job.name,source,report:data.report,orientation:data.base.orientation,base:data.base,display:data.display,preview:data.preview,print:null,repaired:!!(job.repaired||data.report.repaired),embed:null};
        ready=t;
        // The same worker goes on to prepare the full-resolution print surface (it already holds the model), so the page
        // does not copy a 1.3M-triangle mesh into a second worker. ensureCustomPrint sees t.printWorker and waits for it.
        worker.onmessage=null;worker.onerror=null;worker.onmessageerror=null;if(customPrepWorker===worker){customPrepWorker=null;customPrepCancel=null;customLoading=false}watchCustomPrint(t,worker);syncCustomPanel();resolve(t);
      }
    };
    const message={type:'custom-prepare',id,orientation:job.orientation||customDefaults};
    // Phones keep a smaller preview copy (CaviotDevice.device.displayTriangles); desktop leaves the 300k default.
    const displayTriangles=typeof CaviotDevice!=="undefined"?CaviotDevice.device?.displayTriangles:undefined;if(displayTriangles&&displayTriangles!==CustomTemplate.DISPLAY_TRIANGLES)message.displayTriangles=displayTriangles;
    if(job.buffer){message.buffer=job.buffer;worker.postMessage(message,[job.buffer])}else{message.source=job.source;message.report=job.report;worker.postMessage(message)}
  });
}
// The full-resolution print surface is prepared in the background once a custom template is in use.
function ensureCustomPrint(t=customTemplate){
  if(!t||t.print||t.printWorker)return;let worker;try{worker=new Worker('template-worker.js')}catch(error){return}
  // The plain-view crease normals stay on the page; the print worker does not need them.
  watchCustomPrint(t,worker);worker.postMessage({type:'custom-print',id:1,base:{...t.base,crease:undefined}});
  if(customTemplate===t)customSummaryStatus(t);
}
function watchCustomPrint(t,worker){
  t.printWorker=worker;const done=()=>{worker.terminate();if(t.printWorker===worker)t.printWorker=null};
  worker.onmessage=({data})=>{if(data.progress)return;done();if(data.error){if(customTemplate===t)customStatus('Print surface could not be prepared in advance: '+data.error+' Export will try again.','warn');return}t.print=data.print;if(customTemplate===t)customSummaryStatus(t)};
  worker.onerror=e=>{e.preventDefault?.();done();if(customTemplate===t)customStatus('Print surface could not be prepared in advance; export will prepare it.','warn')};
  worker.onmessageerror=()=>{done();if(customTemplate===t)customStatus('Print surface could not be prepared in advance; export will prepare it.','warn')};
}
function dropCustomPrint(t){if(t?.printWorker){t.printWorker.terminate();t.printWorker=null}}
function customSummary(t){
  const r=t.report,notes=[],issues=CustomTemplate.describeProblems(r);let level='';
  const b=t.base.bounds,ext=[b.max[0]-b.min[0],b.max[1]-b.min[1],b.max[2]-b.min[2]],largest=Math.max(...ext);
  // Import already made the mesh watertight (template-worker autoWatertight); anything left is only a neutral note.
  if(issues.length)notes.push('Some openings could not be closed automatically ('+issues.join(', ')+'). Preview works; export closes the final mesh.');
  if(r.inverted)notes.push('Normals were inside-out and have been flipped.');else if(r.flippedFaces)notes.push(r.flippedFaces.toLocaleString()+' inconsistently wound faces were re-oriented.');
  if(r.nonOrientable)notes.push('Some faces could not be oriented consistently.');
  if(r.degenerate||r.duplicate)notes.push('Removed '+(r.degenerate+r.duplicate).toLocaleString()+' degenerate or duplicate faces.');
  if(r.components>1)notes.push(r.components+' separate shells.');
  if(largest<5){level=level||'warn';notes.push('The model is only '+largest.toFixed(2)+' mm across. Was it exported in cm, inches or metres? Change File units.')}
  if(largest>400){level=level||'warn';notes.push('The model is '+Math.round(largest)+' mm across. If that is wrong, change File units.')}
  const s=t.preview.stats;if(!s.outerVertices){level='bad';notes.push('No outward-facing side walls were found for artwork. Try another Up axis.')}
  else if(s.thinVertices/s.outerVertices>.5){level=level||'warn';notes.push('Most outside walls are thinner than 1.6 mm, so relief is suppressed there.')}
  if(t.display)notes.push('Large mesh: preview uses a simplified '+(t.display.indices.length/3).toLocaleString()+'-triangle copy; export uses all '+r.triangles.toLocaleString()+' triangles.');
  else if(r.triangles>250000)notes.push('Large mesh: previews and exports may be slow.');
  notes.push(t.print?'Print surface ready ('+(Number.isFinite(t.print.spacing)?t.print.spacing.toFixed(2)+' mm spacing':'original triangles, already dense')+').':t.printWorker?'Preparing the print surface in the background…':'The print surface is prepared when you use this template.');
  if(!issues.length&&!r.nonOrientable)notes.unshift('Closed, manifold mesh.');
  if(r.autoRepairNote)notes.unshift(r.autoRepairNote);
  return{text:notes.join(' '),level};
}
async function loadCustomTemplateFile(file){
  if(exportBusy){quietNote('model','Wait for the export to finish, then try again.');return}
  if(file.size>CustomTemplate.MAX_BYTES){const message='Could not use '+file.name+': the STL is larger than 100 MB. Simplify it in your mesh tool first.';$('customTemplatePanel').hidden=!customTemplate;if(!customTemplate)quietNote('model',message);customStatus(message,'bad');return}
  const buffer=await file.arrayBuffer();
  // STL has no units. A model far too small to be millimetres is scaled the way slicers do, with a note and one-click undo (no dialog).
  const size=CustomTemplate.quickSize(buffer),units=size?CustomTemplate.guessUnits(size):'mm';
  return useCustomTemplateBuffer(buffer,file.name.replace(/\.stl$/i,'').slice(0,120)||'Custom STL',units==='mm'?customDefaults:{...customDefaults,units},{activate:true,autoUnits:units==='mm'?null:units});
}
async function useCustomTemplateBuffer(buffer,name,orientation,{activate=true,repaired=false,quiet=false,autoUnits=null}={}){
  $('customTemplatePanel').hidden=false;$('customTemplateInfo').textContent=name;customRefusedAt=0;customStatus('Reading '+name+'…');templateStatus('Loading template '+name+'…');
  try{
    if(activate)customActivatePending=true;
    const t=await prepareCustomTemplate({buffer,name,orientation,repaired});if(autoUnits)t.autoUnits=autoUnits;
    installCustomTemplate(t,activate&&customActivatePending);customActivatePending=false;if(!quiet)toast('Template ready: '+name,'success');return t;
  }catch(error){
    if(isCancelled(error))throw error; // the newer preparation owns customActivatePending
    customActivatePending=false;const message='Could not use this STL: '+error.message;customStatus(message,'bad');templateStatus(message,true);if(!quiet&&!customTemplate)quietNote('model',message);
    if(!customTemplate)$('customTemplatePanel').hidden=true;else syncCustomPanel();
    throw error;
  }
}
function installCustomTemplate(t,activate){
  if(customTemplate&&customTemplate!==t)dropCustomPrint(customTemplate);customTemplate=t;customOrientationToUI(CustomTemplate.normalizeOrientation(t.orientation));syncCustomPanel();const summary=customSummary(t);customStatus(summary.text,summary.level);
  t.embedPromise=encodeCustomTemplate(t).then(embed=>{t.embed=embed;return embed}).catch(()=>null);
  if(activate)activateCustomTemplate();
}
function activateCustomTemplate(){
  if(!customTemplate)return;AppState.templateId='custom-stl';AppState.mode='sleeve';
  const base=customTemplate.display||customTemplate.base;setActiveTemplateBase(base);ensureCustomPrint();customSummaryStatus(customTemplate);
  const h=base.height;const fit=s=>{if(s&&(s.designY>h||s.designY<0))s.designY=Math.round(h/2*10)/10};fit(AppState);if(typeof designLayers!=='undefined')designLayers.flat().forEach(fit);
  projectStateToUI();if(AppState.image)scheduleRebuild(true);else renderTemplateBlank();templateView('front');syncTemplateUI();saveSettings();
}
// Personal mode only has the built-in sleeve (brand-labels.js); elsewhere withoutBuiltinSleeve (app-state.js) shows the relief on its own.
const noBuiltinSleeve=()=>typeof CaviotLabels!=='undefined'&&CaviotLabels.builtinSleeve===false;
const NO_SLEEVE_NOTICE='The shape this project was made on is not part of this app, so it opens as the relief on its own. Import an STL to put it on a model.';
function activateBuiltinTemplate(){if(builtinTemplateBase&&templateBase!==builtinTemplateBase)setActiveTemplateBase(builtinTemplateBase)}
// Called by the template selector before it switches.
function beforeTemplateChoice(value){
  if(value!=='custom-stl')customActivatePending=false; // a template still loading must not take over
  if(value==='custom-stl'){
    // Nothing loaded yet: choosing "Custom STL · upload…" opens the file picker (browsers that refuse a
    // picker without a tap still show the hint and focus the upload button).
    if(!customTemplate){$('customTemplatePanel').hidden=true;templateStatus('Choose an STL, OBJ or 3MF file for your shape.',true);try{if(!customLoading)openTemplateUpload()}catch{}$('uploadTemplateBtn').focus();return false}setActiveTemplateBase(customTemplate.display||customTemplate.base);ensureCustomPrint();setTimeout(()=>templateView('front'));return true}
  if(value==='etsyfolger-v1'){if(!builtinTemplateBase){quietNote('model',builtinTemplateError?builtinTemplateError.message:'The '+CaviotLabels.template+' template is still loading. Try again in a moment.');return false}activateBuiltinTemplate();setTimeout(()=>templateView('front'));}
  return true;
}
templateJobData=function(worker,quality){
  if(AppState.templateId!=='custom-stl'||!customTemplate)return undefined;const key=customTemplate.key;
  const raiseOnTexture=CustomTemplate.normalizeOrientation(customTemplate.orientation).raiseOnTexture;
  if(quality==='preview'){if(worker.customTemplateKey===key)return{kind:'custom',key,raiseOnTexture};worker.customTemplateKey=key;return{kind:'custom',key,raiseOnTexture,prepared:customTemplate.preview}}
  return customTemplate.print?{kind:'custom',key,raiseOnTexture,prepared:customTemplate.print}:{kind:'custom',key,raiseOnTexture,base:customTemplate.base};
};
// Width × depth × height as a slicer shows it (the preview is Y up; the file and the export are Z up).
const customSizeText=b=>{const n=a=>{const v=b.max[a]-b.min[a];return v>=100?v.toFixed(0):v.toFixed(1)};return n(0)+' × '+n(2)+' × '+n(1)+' mm'};
const customOriginalInfo=templateInfo;templateInfo=function(){
  if(AppState.templateId!=='custom-stl'||!customTemplate)return customOriginalInfo();
  const plain=noBuiltinSleeve();return{label:customTemplate.name,file:customTemplate.name.replace(/[^\p{L}\p{N} _-]/gu,'').replace(/\s+/g,' ').trim().slice(0,40)||'custom',description:plain?'Your imported STL. Its shape is kept; artwork follows the outer surface.':'Your uploaded STL. Its geometry is kept; artwork follows the outer surface.',surface:customTemplate.name.slice(0,30)+(plain?' · imported shape':' · custom template'),stats:'Custom STL · '+customSizeText(customTemplate.base.bounds),kept:plain?'Imported shape kept':'Template geometry kept',ready:plain?'Your shape is ready. Add an image or text.':'Your template is ready. Add an image or text.'};
};
// Placement helpers read the chart from the template when it has one (custom templates carry theirs).
const customOriginalProfile=SleeveTemplate.profile;SleeveTemplate.profile=base=>base&&base.chart?base.chart:customOriginalProfile(base);
// Bottom logo placement on custom templates is fitted by bottom-brand.js (BottomFit) whenever the template changes.
const customOriginalSync=syncTemplateUI;syncTemplateUI=function(){customOriginalSync();syncCustomPanel()};

// ---------- Orientation and removal ----------
function reorientCustomTemplate(){
  if(!customTemplate)return;const previous=customTemplate,orientation=customOrientationFromUI();customStatus('Re-orienting…');
  prepareCustomTemplate({source:previous.source,report:previous.report,name:previous.name,orientation,repaired:previous.repaired}).then(t=>{if(previous.autoUnits)t.autoUnits=previous.autoUnits;installCustomTemplate(t,AppState.templateId==='custom-stl');dirty()})
    .catch(error=>{if(isCancelled(error))return;customStatus('Could not re-orient: '+error.message,'bad');customOrientationToUI(CustomTemplate.normalizeOrientation(previous.orientation))});
}
$('customUnitsKeep').onclick=()=>{if(!customTemplate)return;$('customUnitsNote').hidden=true;$('customUnits').value='mm';reorientCustomTemplate()};
for(const id of ['customUp','customTurn','customUnits','customAutoAlign'])$(id).addEventListener('change',e=>{e.stopPropagation();reorientCustomTemplate()});
// Raising is a build option, not a geometry change: keep the prepared surfaces and just rebuild the relief.
$('customRaise').addEventListener('change',e=>{e.stopPropagation();if(!customTemplate)return;const t=customTemplate;t.orientation={...t.orientation,raiseOnTexture:e.target.checked};if(AppState.templateId==='custom-stl'){if(AppState.image)scheduleRebuild(true);else renderTemplateBlank()}dirty()});
$('removeTemplateBtn').onclick=()=>{cancelCustomPreparation();const wasActive=AppState.templateId==='custom-stl';dropCustomPrint(customTemplate);customTemplate=null;syncCustomPanel();if(wasActive){AppState.templateId='etsyfolger-v1';if(noBuiltinSleeve()){withoutBuiltinSleeve(AppState);scheduleRebuild()}else activateBuiltinTemplate();projectStateToUI();if(templateBase&&!noBuiltinSleeve()){if(AppState.image)scheduleRebuild(true);else renderTemplateBlank();templateView('front')}saveSettings()}toast('Custom template removed','success');dirty()};

// ---------- Persistence: project files ----------
function blobToDataURL(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)})}
// Decode an embedded template (a base64 data: URL) without fetch(): the website and Mac app CSP (connect-src 'self')
// blocks fetching data: URLs. Only base64 data URLs are accepted, so a project file cannot point the app at a network address.
function dataUrlBytes(url){
  const head=typeof url==='string'?/^data:[^,]*;base64,/i.exec(url.slice(0,256)):null;if(!head)throw Error('The embedded template is not in a format Caviot can read.');
  let binary;try{binary=atob(url.slice(head[0].length))}catch{throw Error('The embedded template is damaged.')}
  const out=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)out[i]=binary.charCodeAt(i);return out;
}
async function gzipBytes(buffer){const stream=new Blob([buffer]).stream().pipeThrough(new CompressionStream('gzip'));return new Uint8Array(await new Response(stream).arrayBuffer())}
// Decompress with the same 100 MB cap as uploads, so a damaged or hostile project cannot exhaust memory.
async function gunzipBytes(bytes,limit=CustomTemplate.MAX_BYTES){
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(),chunks=[];let total=0;
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){reader.cancel().catch(()=>{});throw Error('The embedded template is larger than 100 MB.')}chunks.push(value)}
  const out=new Uint8Array(total);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.byteLength}return out.buffer;
}
// Packs the model in a worker (same bytes as the page would make); falls back to the page if the worker fails.
function encodeStlInWorker(positions,indices,header){
  return new Promise((resolve,reject)=>{let worker;try{worker=new Worker('template-worker.js')}catch(error){reject(error);return}
    worker.onmessage=({data})=>{worker.terminate();if(data.gz)resolve(data.gz);else reject(Error(data.error||'Packing failed.'))};
    worker.onerror=e=>{e.preventDefault?.();worker.terminate();reject(Error(e.message||'Packing failed.'))};
    worker.onmessageerror=()=>{worker.terminate();reject(Error('Packing failed.'))};
    worker.postMessage({type:'encode-stl',id:1,positions,indices,header})});
}
async function encodeCustomTemplate(t){
  const header='Caviot custom template: '+t.name.slice(0,50);
  const gz=await encodeStlInWorker(t.source.positions,t.source.indices,header).catch(()=>gzipBytes(CustomTemplate.toBinarySTL(t.source.positions,t.source.indices,header)));
  // Skip building a data URL that could never be embedded (base64 is 4/3 of the bytes plus the prefix).
  const fits=Math.ceil(gz.byteLength/3)*4+64<=CUSTOM_EMBED_LIMIT,dataUrl=fits?await blobToDataURL(new Blob([gz],{type:'application/gzip'})):null;
  return{gz,dataUrl:dataUrl&&dataUrl.length<=CUSTOM_EMBED_LIMIT?dataUrl:null,bytes:gz.byteLength};
}
function customTemplateProjectEntry(){
  if(!customTemplate||AppState.templateId!=='custom-stl')return null;
  if(!customTemplate.embed)throw Error('The custom template is still being packed. Try saving again in a moment.');
  if(!customTemplate.embed.dataUrl)quietNote('bar','The template STL is too large to embed ('+(customTemplate.embed.bytes/1048576).toFixed(1)+' MB compressed). Keep the STL file; you will be asked to upload it when reopening.');
  return{kind:'custom-stl',name:customTemplate.name,triangles:customTemplate.report.triangles,repaired:!!customTemplate.repaired,orientation:CustomTemplate.normalizeOrientation(customTemplate.orientation),mesh:customTemplate.embed.dataUrl};
}
// Returns a notice for the "Project opened" toast (a separate toast would be replaced by it at once).
async function restoreProjectTemplate(p){
  const t=p.version===4?p.template:null;
  if(t&&t.mesh){
    try{const bytes=dataUrlBytes(t.mesh),buffer=await gunzipBytes(bytes);await useCustomTemplateBuffer(buffer,t.name,t.orientation,{activate:false,repaired:t.repaired,quiet:true});p.settings.templateId='custom-stl';AppState.templateId='custom-stl';setActiveTemplateBase(customTemplate.display||customTemplate.base);ensureCustomPrint();setTimeout(()=>templateView('front'),50);return}
    catch(error){if(isCancelled(error))throw Error('Another template was loaded while opening the project. Open it again.');p.settings.templateId='etsyfolger-v1';if(noBuiltinSleeve()){withoutBuiltinSleeve(p.settings);return 'The shape saved in this project did not open here, so the relief opens on its own. Import an STL to put it on a model.'}activateBuiltinTemplate();return 'The embedded template could not be loaded: '+error.message+' Using the '+CaviotLabels.template+' instead.'}
  }
  if(t&&!t.mesh){if(customTemplate&&customTemplate.name===t.name){p.settings.templateId='custom-stl';AppState.templateId='custom-stl';setActiveTemplateBase(customTemplate.display||customTemplate.base);ensureCustomPrint();return (noBuiltinSleeve()?'Using the loaded STL ':'Using the loaded template ')+t.name+'; check that it is the same STL.'}p.settings.templateId='etsyfolger-v1';if(noBuiltinSleeve()){withoutBuiltinSleeve(p.settings);return 'This project used the STL "'+t.name+'", which was too large to embed. Import that STL again.'}activateBuiltinTemplate();return 'This project used the custom template "'+t.name+'", which was too large to embed. Upload that STL with Upload STL template.'}
  if(p.settings.templateId==='custom-stl'&&!t)p.settings.templateId='etsyfolger-v1';
  if(p.settings.templateId==='etsyfolger-v1'&&noBuiltinSleeve()){const sleeve=p.settings.mode==='sleeve';withoutBuiltinSleeve(p.settings);return sleeve?NO_SLEEVE_NOTICE:''}
  if(p.settings.templateId==='etsyfolger-v1')activateBuiltinTemplate();
  return '';
}
function fallbackToBuiltin(){if(AppState.templateId!=='custom-stl')return;AppState.templateId='etsyfolger-v1';if(noBuiltinSleeve()){withoutBuiltinSleeve(AppState);projectStateToUI();scheduleRebuild();return}if(builtinTemplateBase){activateBuiltinTemplate();projectStateToUI();if(AppState.image)scheduleRebuild(true);else renderTemplateBlank();templateView('front')}else projectStateToUI()}
// Custom templates are never remembered between visits: the studio always starts on its default and a custom
// template loads only from an upload or a project that embeds one. Earlier builds kept the last upload in
// IndexedDB and restored it on start-up; delete that database so an old template stops coming back.
function forgetStoredCustomTemplates(){try{self.indexedDB?.deleteDatabase('icaviot.templates.v1')}catch{}}
// Keep the displayed surface in step with templateId whenever settings are reloaded (undo/redo, project open).
function syncTemplateBaseToState(){
  if(AppState.templateId==='custom-stl'){if(customTemplate){const base=customTemplate.display||customTemplate.base;if(templateBase!==base){setActiveTemplateBase(base);ensureCustomPrint()}}else if(noBuiltinSleeve()&&!customLoading){AppState.templateId='etsyfolger-v1';withoutBuiltinSleeve(AppState)}else if(builtinTemplateBase&&!customLoading){AppState.templateId='etsyfolger-v1';activateBuiltinTemplate()}}
  else if(AppState.templateId==='etsyfolger-v1')activateBuiltinTemplate();
}
const customOriginalLoadSettings=loadSettings;loadSettings=function(...args){customOriginalLoadSettings(...args);syncTemplateBaseToState()};
const customStartup=()=>{forgetStoredCustomTemplates();syncCustomPanel();fallbackToBuiltin()};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',customStartup);else customStartup();
