'use strict';
// Names and wording that depend on the build. The website, the Mac app and the phone apps have no built-in model: the
// the editor opens on a blank build plate (empty-start.js) and every label is neutral. Personal mode (Jason's PC copy only:
// `node serve.mjs --personal` loads personal/personal.js before this file) adds his built-in model with its own name,
// files, size presets and wording from globalThis.CaviotPersonalPack. Native mode is on when the phone build flag is set
// (mobile/scripts/sync-www.mjs injects window.CAVIOT_NEUTRAL_LABELS before this file) or when running inside Capacitor.
const CaviotLabels=(()=>{
  const g=globalThis;let native=false;
  try{native=!!(g.CAVIOT_NEUTRAL_LABELS||(g.Capacitor&&typeof g.Capacitor.isNativePlatform==='function'&&g.Capacitor.isNativePlatform()))}catch{}
  const builtinSleeve=g.CAVIOT_PERSONAL===true;
  const pack=builtinSleeve&&g.CaviotPersonalPack&&typeof g.CaviotPersonalPack==='object'?g.CaviotPersonalPack:{};
  const model=pack.template||{};
  const template=model.label||'Built-in model',templateFile=model.file||'Built-in-model';
  // Where the built-in model's files live (personal/templates/ on the PC copy). Empty outside personal mode.
  const assets={stl:model.stl||'',surface:quality=>model.surface?String(model.surface).replace('{quality}',quality):''};
  const t=s=>s;
  const hiddenPresets=[];
  const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
  function applyDom(doc){
    if(!doc)return;
    const choice=doc.getElementById('templateChoice');
    if(!builtinSleeve){choice?.querySelector('option[value="etsyfolger-v1"]')?.remove();return}
    if(choice&&!choice.querySelector('option[value="etsyfolger-v1"]')){const o=doc.createElement('option');o.value='etsyfolger-v1';o.textContent=model.option||template;choice.prepend(o);choice.value='etsyfolger-v1'}
    // Personal size presets go in front of the neutral ones; the pack's default preset is selected.
    const select=doc.getElementById('lighterChoice');
    if(select&&Array.isArray(pack.presetGroups)&&!select.dataset.personal){select.dataset.personal='1';
      const html=pack.presetGroups.map(([label,options])=>'<optgroup label="'+esc(label)+'">'+options.map(([id,text])=>'<option value="'+esc(id)+'">'+esc(text)+'</option>').join('')+'</optgroup>').join('');
      select.insertAdjacentHTML('afterbegin',html);if(pack.defaultPreset)select.value=pack.defaultPreset}
    // Plain text swaps, selector → text (or {html}).
    for(const[selector,value]of Object.entries(pack.text||{}))for(const el of doc.querySelectorAll(selector)){if(value&&typeof value==='object')el.innerHTML=value.html;else el.textContent=value}
    for(const[selector,attrs]of Object.entries(pack.attrs||{}))for(const el of doc.querySelectorAll(selector))for(const[name,value]of Object.entries(attrs))el.setAttribute(name,value);
  }
  return{native,builtinSleeve,personal:pack,template,templateFile,assets,t,hiddenPresets,applyDom};
})();
// Scripts sit at the end of <body>, so the markup is already there: apply now, before the app reads the controls.
if(typeof document!=='undefined'){if(document.getElementById('templateChoice'))CaviotLabels.applyDom(document);else if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>CaviotLabels.applyDom(document));else CaviotLabels.applyDom(document);}
if(typeof module!=='undefined')module.exports=CaviotLabels;
