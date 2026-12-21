'use strict';
document.getElementById('emptyUpload')?.addEventListener('click',()=>els.fileInput.click());

const guide=document.createElement('dialog');
guide.className='product-dialog';guide.setAttribute('aria-labelledby','guideTitle');
// Personal mode (local copy only) adds its own sections for the built-in model from personal/personal.js, and keeps the
// fitted-cover guide sections (below). The shipped guide does not have them, so the
// public studio no longer depends on simple-studio.js removing them at runtime.
const personalStudio=typeof CaviotLabels!=='undefined'&&CaviotLabels.builtinSleeve===true;
const personalDialInFit=personalStudio?'<h3>2. Dial in the fit</h3><p>For a fitted cover, measure the object with calipers. Enter its width and depth, then export a 5 mm fit ring. Print and test it before the full cover. Looseness adds to the total cavity width and depth, not to each side. Confirm that buttons, openings and moving parts remain accessible.</p>\n':'';
const personalHalfWhole=personalStudio?'<p><strong>Half</strong> creates one 180° shell, not a matched pair. <strong>Whole</strong> creates a full 360° cover. <strong>Logo only</strong> retains a thin curved backing; it is not a freestanding cutout. Fit rings are always 360°.</p>':'';
const personalGuide=typeof CaviotLabels!=='undefined'&&CaviotLabels.personal&&typeof CaviotLabels.personal.guide==='string'?CaviotLabels.personal.guide:'';
guide.innerHTML=`<div class="guide-kicker">CAVIOT / MAKER GUIDE</div><div class="dialog-heading"><h2 id="guideTitle">Your first successful print.</h2><button class="btn btn-ghost" data-close>Close</button></div>
<h3>1. Start on the empty build plate</h3><p>Drop in an image or type text and export it on its own: just the letters or the logo, or with an outline, a rectangle or a plate behind it. Or import an STL, OBJ or 3MF and the design goes onto that model. Choose Raised or Carved, and use Move design to drag it where you want it. Every export is a closed, watertight STL, ready for your slicer.</p><h3>Moving around the 3D view</h3><p>Drag to spin around the model. Right-drag (or Shift-drag) to pan. Scroll to zoom toward the spot under the mouse. Double-click a spot to spin and zoom around it, or double-click empty space to fit. Keys: F fit, 1 front, 2 back, 3 left, 4 right, 5 top, 6 bottom, 0 angled. The same views are on the buttons at the right of the view.</p>${personalGuide}
<h3>Use your own STL</h3><p>${personalStudio?'Choose Custom STL in the Model panel and pick':'Use Import STL and pick'} any binary or ASCII STL, OBJ or 3MF, or drop the file on the 3D view. It becomes the object your artwork wraps around, with the same front/back layers, raised/carved finish and depth tools. The model stays the way the file was saved (Z up, like Cura and PrusaSlicer), and the export matches it. If it lies on its side, change Up axis (OBJ files from Blender are often Y up), Turn or File units. A file that is far too small to be in millimetres (saved in inches or metres) is scaled for you, with a note and a Keep millimetres button. Trace model into artwork is different: it makes a flat picture of a model seen from above, for tags and plates. Auto and Face the widest side to the front are there if you want them. The file must be a closed (watertight) mesh to export, and import makes it one automatically: holes are capped and stray faces removed the moment you import. Very dense meshes preview with a simplified copy and export at full resolution; the print surface for a mesh near the 2,000,000-triangle limit takes up to half a minute to prepare in the background. Save project embeds the shape (up to about 18 MB compressed), so opening the project brings it back. Flatten STL into artwork keeps the older option of turning an STL's top view into a height map.</p>
${personalDialInFit}<h3>3. Make your design</h3><p>Upload a PNG or JPG, paste an image, or type lettering. Pictures are sharpened automatically so details stay legible and the relief stays crisp. Set the design size, raised or carved finish, and depth. Drag to orbit, right-drag to pan, and scroll or pinch to zoom.</p>
<h3>Photo to relief</h3><p>A regular photo is too detailed for a 0.4 mm nozzle on a small part. Shadow is the usual style: one solid shape of the subject, at one height, with clean edges. Bold silhouette, thickened line art, a 3-level relief, smooth gray, and a lithophane are still there. Shadow stays off until you choose it, so a logo is unchanged. Crop to the face you are printing on. Nothing is left thinner than 0.8 mm: a thin leg, ear or tail is thickened, and the rest of the shape is not grown into a blob. Shadow finds the subject with a small model (loaded then, not on a low-memory phone). If that cannot run, tap the subject. The background is not raised. Cut out makes a hole of that shape. Swap subject and background is still there. The original photo is kept, so you can change the style or turn it off. iPhone HEIC photos open in the browser. The shape's fit and wall thickness stay as they are.</p>
<h3>Front and back designs</h3><p>Click a logo on the model to select its controls, or use the Front/Back editing buttons to choose an empty side. Hold the mouse wheel on a logo and drag to move it; release to return to orbiting. Rolling the wheel still zooms. Copy to the other side for matching artwork. Link settings keeps size, opposite placement and image processing matched; turn it off for separate adjustments. Artwork and text remain separate. Every selected design has its own depth, Raised/Carved, Even depth and Sharp edges settings. Use + Text to add lettering alongside images. Dropping another image asks whether to add it or replace the selected design. Up to 12 designs can share a model. Use Undo or Ctrl+Z to undo an edit, and Redo or Ctrl+Shift+Z to restore it. Hide tools slides the panel into shortcut icons; click an icon to reopen its controls.</p><h3>Even relief on the shape</h3><p>Even depth uses the visible artwork silhouette. Turn it off for image-brightness relief. Placement follows distance around the shape; displacement follows local outward surface normals. Carved designs leave at least 0.8 mm of measured wall along those normals. Sharp edges builds distinct letter sidewalls and keeps the design 1.2 mm clear of rims and cutouts. Turn Sharp edges off for a tapered transition. Designs overlapping those zones taper or clip there. Keep the design clear of openings for a complete impression.</p><h3>4. Export and inspect</h3><p>STL and OBJ use millimeters; 3MF can carry a colour per design. Exports are checked for open edges, non-manifold edges and zero-area faces. These checks do not prove printability or rule out self-intersections. Inspect the final mesh and layer preview in your slicer.</p>${personalHalfWhole}
<h3>Make watertight</h3><p>Use Make watertight below the model to weld vertices within 0.00001 mm, remove duplicate and collapsed faces, and patch isolated missing triangular faces with edges up to 2 mm. It checks open edges, non-manifold edges and vertices, and winding conflicts. Larger holes, intersecting surfaces and winding conflicts need further repair; they are not automatically rebuilt. ${personalStudio?'Your cavity and designed openings remain intact.':'The imported shape stays intact, including its openings.'} After using the button, repair also runs on the full-resolution STL/OBJ export for this session. Settings changes require a fresh preview check. Inspect the export in your slicer.</p><h3>Keep your work</h3><p>Save project downloads an <code>.icaviot</code> file with every design, its settings, editable lettering and a PNG backup of its appearance. Open project restores both sides and their layers. Included fonts are restored automatically; additional custom fonts must be available in this browser to edit the lettering. Your settings are remembered on this browser. Save a project file to keep your artwork safe.</p>
<h3>Privacy</h3><p>Artwork and mesh processing stay on your device. There is no account or analytics. The included fonts are open-license (SIL Open Font License or Apache 2.0); their licenses are in fonts/notices. Additional uploaded fonts are stored in this browser until you remove them. Hosting providers may process normal access logs. Use artwork and fonts you have permission to use.</p><p>Caviot is an independent design tool. Physical fit and manufacturing performance require testing.</p>
<p><a href="about.html">About Caviot Studio</a> · <a href="acknowledgements.html">Acknowledgements</a></p>`;
document.body.appendChild(guide);
guide.querySelector('[data-close]').onclick=()=>guide.close();
document.getElementById('guideBtn').onclick=()=>guide.showModal();
guide.addEventListener('click',e=>{if(e.target===guide){const r=guide.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)guide.close()}});

let projectDirty=false;
let projectRevision=0;
function dirty(){projectDirty=true;projectRevision++;document.title='• '+document.getElementById('projectName').value+' — Caviot Studio '+APP_BUILD}
function clean(){projectDirty=false;document.title=document.getElementById('projectName').value+' — Caviot Studio '+APP_BUILD}
document.querySelector('.shell').addEventListener('input',e=>{if(e.target.id!=='projectFile')dirty()});
document.querySelector('.shell').addEventListener('change',e=>{if(e.target.id!=='projectFile')dirty()});
const originalSetDesignImage=setDesignImage;
setDesignImage=function(img,label){originalSetDesignImage(img,label);dirty()};
window.addEventListener('beforeunload',e=>{if(projectDirty){e.preventDefault();e.returnValue=''}});
function safeFilename(){return (document.getElementById('projectName').value.trim()||'Untitled design').replace(/[^\p{L}\p{N} _-]/gu,'').slice(0,80)||'icaviot-design'}
// The project object written by Save project (and by the phone autosave, which passes its own image encoder and
// leaves the custom template out). Throws when the template is still being packed.
function buildProjectData({encodeImage=null,withTemplate=true}={}){
  let image=null;
  // Format 1 kept one image; later formats keep each design's image in its layer, so skip the unused encode.
  if(AppState.image&&typeof serializeDesignSides!=='function'){const c=document.createElement('canvas');c.width=AppState.image.width;c.height=AppState.image.height;const ctx=c.getContext('2d');if(!ctx)throw Error('Not enough memory to save this design');ctx.drawImage(AppState.image,0,0);image=c.toDataURL('image/png')}
  const settings=collectSettings();
  // Defaults match the files written before these fields existed, so a plain sleeve or an image design
  // saves the same bytes. A flat text backing is stored only once it differs from letters-only / 2 mm.
  if(settings.textBacking==='none')delete settings.textBacking;
  if(settings.logoPlate!=='none')delete settings.logoPlate;
  if(settings.outlineMargin===2)delete settings.outlineMargin;
  if(settings.patch==null)delete settings.patch;
  if(settings.minFeature===0)delete settings.minFeature;
  const p={format:'icaviot-project',version:1,name:document.getElementById('projectName').value.slice(0,80),source:(AppState.sourceLabel||'Artwork').slice(0,300),settings,image};
  if(typeof serializeDesignSides==='function'){p.version=2;p.sides=encodeImage?null:serializeDesignSides();p.activeSide=activeDesignSide;p.linkSides=linkedSideSettings;p.image=null;}// the autosave skips the format-2 copy that is dropped below
  if(typeof serializeDesignLayers==='function'){p.version=3;p.layers=serializeDesignLayers(encodeImage);p.selectedIds=designSides.map(s=>s?.id||null);delete p.sides;}
  // Version 4 adds the (optional) embedded custom STL template.
  p.version=4;p.template=withTemplate&&typeof customTemplateProjectEntry==='function'?customTemplateProjectEntry():null;
  return p;
}
function saveProject(){
  try{
    const p=buildProjectData();
    const content=JSON.stringify(p);ProjectFormat.decode(content);
    downloadBlob(new Blob([content],{type:'application/json'}),safeFilename()+'.icaviot');clean();toast('Project download started — keep the file to reopen your design','success');
  }catch(error){quietNote('bar','Could not save: '+error.message)}
}
document.getElementById('saveProject').onclick=saveProject;
document.getElementById('openProject').onclick=()=>document.getElementById('projectFile').click();
const projectImage=src=>new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>i.width*i.height<=MAX_IMAGE_PIXELS?resolve(i):reject(Error('Artwork exceeds 24 megapixels.'));i.onerror=()=>reject(Error('Project artwork is damaged.'));i.src=src});
// Applies a decoded project (ProjectFormat.decode) to the studio. Used by Open project and by the phone autosave
// restore. Returns false when the user keeps the current design, otherwise the template notice ('' when none).
async function openProjectData(p,{revision=projectRevision,confirmReplace=true,announce=true}={}){
    let img=null,sideImages=null,layerImages=null;
    if(p.image){img=await projectImage(p.image)}
    if(p.version===2){sideImages=await Promise.all(p.sides.map(s=>!s.image?null:projectImage(s.image)));img=sideImages[p.activeSide];}
    if(p.version===3||p.version===4){layerImages=await Promise.all(p.layers.map(list=>Promise.all(list.map(s=>!s.image?null:projectImage(s.image)))));for(const layer of p.layers.flat()){if(layer.photoSource)layer.photoSourceImage=await projectImage(layer.photoSource);}const selected=Math.max(0,p.layers[p.activeSide].findIndex(s=>s.id===p.selectedIds[p.activeSide]));img=layerImages[p.activeSide][selected]||null;}
    if(projectRevision!==revision)throw Error('The current design changed while opening. Please open the project again.');
    if(confirmReplace&&projectDirty&&!confirm('Replace this unsaved design? Cancel to save it first.'))return false;
    clearTimeout(AppState.rebuildTimer);AppState.rebuildTimer=null;
    if (!Object.hasOwn(p.settings,'templateId')) p.settings.templateId='parametric';
    const templateNotice=typeof restoreProjectTemplate==='function'?await restoreProjectTemplate(p):'';
    loadSettings(p.settings);AppState.text='';AppState.textRenderId++;els.textInput.value='';
    document.getElementById('projectName').value=p.name||'Untitled design';
    if(img){AppState.image=img;AppState.imageName=p.source;AppState.sourceLabel=p.source;els.fileName.textContent=typeof sourceLabelForDisplay==='function'?sourceLabelForDisplay(p.source):p.source;els.fileName.style.display='';setEmptyState(false)}
    else{AppState.image=null;AppState.heightmap=null;AppState.lastValidation=null;AppState.sourceLabel='—';AppState.hmRows=0;AppState.hmCols=0;els.fileName.style.display='none';if(meshObj){scene.remove(meshObj);meshObj.geometry.dispose();disposeMaterial(meshObj.material);meshObj=null}setEmptyState(true);drawHeightmapPreview()}
    if(p.version>=3)restoreDesignLayers(p.layers,layerImages,p.activeSide,p.selectedIds);else restoreDesignSides(p.version===2?p.sides:null,sideImages,p.activeSide||0);linkedSideSettings=p.version>=2&&!!p.linkSides;$('linkDesignSettings').checked=linkedSideSettings;
    projectStateToUI();updateDevicePresetTip(AppState.preset);if(img)scheduleRebuild(true);else if(templateActive())renderTemplateBlank();updateStats();saveSettings();clean();if(typeof resetEditHistory==='function')resetEditHistory();if(typeof showFontNote==='function'){const fontNotice=typeof removedProjectFontNotice==='function'?removedProjectFontNotice(p):'';if(fontNotice)showFontNote(fontNotice);else clearFontNote()}if(announce){const notice=templateNotice;toast(notice?'Project opened. '+notice:'Project opened',/could not|too large/.test(templateNotice)?'error':'success')}
    return templateNotice;
}
document.getElementById('projectFile').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  try{
    if(file.size>36*1024*1024)throw Error('Project exceeds 36 MB.');
    const revision=projectRevision;
    const p=ProjectFormat.decode(await file.text());
    await openProjectData(p,{revision});
  }catch(error){quietNote('bar','Could not open: '+error.message)}
};

document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();saveProject()}});

let exportBusy=false;
const plainExportButtonLabel=els.generateBtn.innerHTML;
function exportCurrent(format){
  if (templateActive()) { exportTemplate(format); return; }
  if(exportBusy)return;
  // Nothing on the build plate yet: the empty state is already asking. No extra dialog.
  if(!AppState.image)return null;
  exportBusy=true;els.generateBtn.disabled=true;els.downloadObjBtn.disabled=true;els.generateBtn.textContent='Preparing…';
  const name=safeFilename(),mode=AppState.mode,started=performance.now();
  // Flat and logo exports have no worker progress events. The clock is what shows the job is still going.
  const ticker=setInterval(()=>{if(exportBusy)els.generateBtn.textContent='Preparing… '+Math.round((performance.now()-started)/1000)+' s'},1000);
  const done=()=>{clearInterval(ticker);exportBusy=false;els.generateBtn.disabled=!AppState.image;els.downloadObjBtn.disabled=!AppState.image;els.generateBtn.innerHTML=plainExportButtonLabel};
  // Yield so progress paints before rasterizing the source.
  setTimeout(()=>{
    let worker;
    try{
      const built=buildHeightmapAtDetail(photoWorkingDetail(MC.getExportDetail(AppState.detail)));
      if(!built)throw Error('Add a valid image first.');
      const options=meshOptionsFromState(built.hm,built.rows,built.cols,built.mask);
      try{worker=new Worker('export-worker.js')}catch(error){done();quietNote('bar','Export could not run. Reload the page and try again.');return}
      // Same five-minute quiet limit as a sleeve. The old 60s cap killed detailed plates that were still working.
      const timer=setTimeout(()=>{worker.terminate();done();quietNote('bar','Export took too long. Lower export detail and try again.')},300000);
      worker.onerror=event=>{event.preventDefault?.();clearTimeout(timer);worker.terminate();done();quietNote('bar','Export could not run'+(event.message?': '+event.message:'')+'. Reload the page and try again.')};
      // A result that cannot be received (messageerror) would otherwise leave the button busy until the five-minute timeout.
      worker.onmessageerror=()=>{clearTimeout(timer);worker.terminate();done();quietNote('bar','Export could not run: the result could not be read. Reload the page and try again.')};
      worker.onmessage=({data})=>{
        clearTimeout(timer);worker.terminate();done();
        if(data.error){quietNote('bar',data.error);return}
        const payload=format==='obj'?data.text:data.buffer;
        const empty=format==='obj'?!payload:!(payload instanceof ArrayBuffer)||payload.byteLength<84;
        if(empty||!data.validation||typeof data.validation.triCount!=='number'){quietNote('bar','Export produced an empty file. Nothing was saved.');return}
        const saved=downloadBlob(new Blob([payload],{type:format==='obj'?'model/obj':'model/stl'}),name+'_'+mode+'.'+format);
        if(saved===false)return;
        if(data.textReliefError)console.warn('Exported with grid lettering:',data.textReliefError);toast(format.toUpperCase()+' exported — '+data.validation.triCount.toLocaleString()+' triangles. Inspect in your slicer.','success');
      };
      worker.postMessage({options,format,repair:repairOnExport});
    }catch(error){if(worker)worker.terminate();done();quietNote('bar','Export failed: '+error.message)}
  },30);
}

// Supply accessible names for legacy controls whose labels were visual divs.
document.querySelectorAll('.sidebar input:not([type=file]),.sidebar select').forEach(el=>{
  if(el.getAttribute('aria-label')||document.querySelector('label[for="'+el.id+'"]')||el.closest('label'))return;
  const field=el.closest('.field,.big-field');
  const label=field?.querySelector('.field-label,.big-field-label')?.textContent.trim();
  el.setAttribute('aria-label',label||({textInput:'Design text',imageScale:'Logo size',depthIn:'Relief depth',wrapInnerWidth:'Inner width in millimeters',wrapInnerDepth:'Inner depth in millimeters'})[el.id]||el.id);
});
