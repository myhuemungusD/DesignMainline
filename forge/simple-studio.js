'use strict';
// The studio has no shape or output choices. You type text or add an image and export it as a printable piece, or
// import an STL and the design goes onto it (empty-start.js picks the mode). So these controls are not on the page:
// Wrap / Logo only / Flat plate, the Model list (fitted cover), Output shape, the fitted-cover size panel and the curved plate.
// "Trim flat plate to image" is not a sidebar choice: text and logos use Backing (outline, rectangle or none). The
// checkbox still trims smooth, lithophane and grid photo exports, so it sits inside the photo tools, shown only then.
// Personal mode (serve.mjs --personal: the old built-in sleeve, kept for the CI browser tests) keeps every control.
(() => {
  if (typeof document === 'undefined') return;
  const personal = typeof CaviotLabels !== 'undefined' && CaviotLabels.builtinSleeve === true;
  document.body.classList.add(personal ? 'personal-studio' : 'simple-studio');
  if (personal) return;
  const style = document.createElement('style');
  style.textContent =
    'body.simple-studio .mode-pills,body.simple-studio .output-mode-panel,body.simple-studio #templateChoice,body.simple-studio label[for=templateChoice],' +
    'body.simple-studio #sleevePanel,body.simple-studio #bendSection{display:none!important}';
  document.head.appendChild(style);
  // "Flat plate size" now just sizes the piece you export (width, backing, thickness).
  const label = document.querySelector('#flatPanel .panel-label');
  if (label && /flat plate size/i.test(label.textContent)) label.textContent = 'Size & backing';
  // The empty plate still uses the internal id "parametric". The fitted-cover row must not stay in the hidden list.
  // Clear the selection first so removing the current option cannot switch the studio onto Custom STL.
  const choice = document.getElementById('templateChoice');
  const preset = choice && choice.querySelector('option[value="parametric"]');
  if (preset) {
    if (choice.value === 'parametric') choice.value = 'custom-stl';
    preset.remove();
  }
  const upload = document.getElementById('uploadTemplateBtn');
  if (upload) upload.textContent = 'Import STL';
  const removeBtn = document.getElementById('removeTemplateBtn');
  if (removeBtn) removeBtn.textContent = 'Remove STL';
  // The phone sheet still described the hidden output-shape control, and its model button said "Use my own shape"
  // (there is no built-in shape here). The quick bar already says Import STL.
  const allSmall = document.querySelector('#phoneAllSettings summary small');
  if (allSmall) allSmall.textContent = 'Image options, export quality, repair';
  for (const id of ['phoneOwnSleeve', 'phoneStartOwnSleeve']) {
    const button = document.getElementById(id);
    if (button && /own shape/i.test(button.textContent)) button.textContent = 'Import STL';
  }
  // Photo styles that are not a plain logo still read this checkbox (smooth, lithophane, and the grid fallback).
  // Text and logos hide it and use the backing choices instead. Inside #photoTools it only appears with those styles.
  const trim = document.getElementById('silhouette')?.closest('label');
  const photoTools = document.getElementById('photoTools');
  if (trim && photoTools) {
    const span = trim.querySelector('span');
    if (span) span.textContent = 'Trim to the image';
    photoTools.appendChild(trim);
  }
  const tipsTitle = document.querySelector('#tipsContent strong');
  if (tipsTitle) tipsTitle.textContent = 'Design, then export';
  const tips = document.getElementById('sizeTips');
  if (tips)
    tips.textContent =
      'Add text or a logo and export a closed STL, or import an STL and put the design on it. Inspect the model in your slicer and choose settings for your printer and material. See the Guide for details.';
  const guide = document.querySelector('.product-dialog');
  if (guide) {
    for (const heading of [...guide.querySelectorAll('h3')]) {
      if (heading.textContent.trim() !== '2. Dial in the fit') continue;
      const next = heading.nextElementSibling;
      if (next && next.tagName === 'P') next.remove();
      heading.remove();
    }
    for (const paragraph of [...guide.querySelectorAll('p')]) {
      const text = paragraph.textContent;
      if (text.startsWith('Half creates one 180')) paragraph.remove();
      else if (text.includes('Choose Custom STL in the Model panel'))
        paragraph.innerHTML = paragraph.innerHTML.replace('Choose Custom STL in the Model panel and pick', 'Use Import STL and pick');
      else if (text.includes('Your cavity and designed openings remain intact.'))
        paragraph.innerHTML = paragraph.innerHTML.replace(
          'Your cavity and designed openings remain intact.',
          'The imported shape stays intact, including its openings.'
        );
    }
  }
})();
