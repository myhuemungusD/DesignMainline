"use strict";
const toolsHeader=document.createElement('div');toolsHeader.className='tools-heading';toolsHeader.appendChild($('mobileSettingsBtn'));document.querySelector('.topbar').prepend(toolsHeader);
const depthControls=document.createElement('div');depthControls.id='selectedFinish';depthControls.append($('depthIn').closest('.big-field'),$('modeRaised').closest('.pill-toggle'),$('invertRelief'),$('invertReliefHint'));$('designSizing').after(depthControls);
const outputPanel=document.createElement('section');outputPanel.className='panel output-mode-panel';outputPanel.innerHTML='<div class="panel-label">Output shape</div>';outputPanel.appendChild(document.querySelector('.mode-pills'));// The Model panel (template picker, Upload STL, Combine STLs) stays first, as in index.html, and Output shape sits under it.
document.querySelector('.template-select-panel').after(outputPanel);
