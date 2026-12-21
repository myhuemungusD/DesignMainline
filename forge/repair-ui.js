'use strict';
let repairOnExport=false;
const repairIdleNote=(typeof CaviotLabels!=='undefined'&&CaviotLabels.builtinSleeve===false)?'Checks the current mesh. Openings in an imported STL stay.':'Checks the current mesh; preserves the model cavity.';
const repairPanel=document.createElement('div');repairPanel.className='mesh-repair-panel';repairPanel.innerHTML='<button class="btn btn-ghost btn-sm" id="makeWatertight">Make watertight</button><span id="repairStatus" role="status">'+repairIdleNote+'</span>';
document.querySelector('.canvas-wrap')?.appendChild(repairPanel);
if(!repairPanel.isConnected)document.getElementById('threeContainer').parentElement.appendChild(repairPanel);
const repairButton=document.getElementById('makeWatertight'),repairStatus=document.getElementById('repairStatus');
repairButton.onclick=()=>{
 if(!previewMesh?.positions?.length){repairStatus.textContent='Add a design or load a shape first.';return}
 if(exportBusy)return;
 const revision=projectRevision,source=previewMesh;let worker;
 // A worker that cannot start (out of memory, blocked script) must not leave the button disabled for good.
 try{worker=new Worker('repair-worker.js')}catch{repairStatus.textContent='Repair could not run. Reload and try again.';return}
 repairButton.disabled=true;repairStatus.textContent='Checking and repairing mesh…';
 const end=()=>{clearTimeout(timer);worker.onmessage=worker.onerror=worker.onmessageerror=null;worker.terminate();repairButton.disabled=false};
 const timer=setTimeout(()=>{end();repairStatus.textContent='Repair timed out. Reduce mesh detail and try again.'},90000);
 // preventDefault: the failure is shown in the status line; it is not also an uncaught error in the console.
 worker.onerror=e=>{e?.preventDefault?.();end();repairStatus.textContent='Repair could not run. Reload and try again.'};
 // A result too large to copy back (messageerror) would otherwise leave the repair running until the 90 s timeout.
 worker.onmessageerror=()=>{end();repairStatus.textContent='Repair could not run. Reload and try again.'};
 worker.onmessage=({data})=>{end();if(data.error){repairStatus.textContent=data.error;return}if(projectRevision!==revision||previewMesh!==source){repairStatus.textContent='Design changed during repair. Run the check again.';return}
 const r=data.report;repairOnExport=true;
 // Keep the original appearance when no geometry changed.
 if(r.welded||r.removed||r.filled){replaceTemplateMesh(data.positions,data.indices);dirty()}
 repairStatus.textContent=r.alreadyClosed?'Already watertight: no open edges, non-manifold edges/vertices or winding conflicts, so nothing was changed. Export checks again at full resolution and repairs only if needed. Self-intersections are not checked.':(r.closed?'Closed mesh: no open edges or non-manifold edges/vertices.':`Remaining: ${r.boundary} open edges, ${r.nonManifold} non-manifold edges, ${r.nonManifoldVertices} non-manifold vertices, ${r.winding} winding conflicts.`)+` Welded ${r.welded}; removed ${r.removed} faces; patched ${r.filled} tiny holes. Repair also runs at export resolution. Self-intersections are not checked.`;
 };
 try{worker.postMessage({positions:source.positions,indices:source.indices})}catch{end();repairStatus.textContent='Repair could not run. Reload and try again.'}
};
document.querySelector('.shell').addEventListener('input',()=>{repairStatus.textContent=repairOnExport?'Design changed. Repair will run again on export.':repairIdleNote});
const beforeRepairReplace=replaceTemplateMesh;replaceTemplateMesh=function(...args){beforeRepairReplace(...args);repairStatus.textContent=repairOnExport?'Design updated. Check again or export with repair enabled.':repairIdleNote};
