'use strict';
// Caviot Studio icon set: line icons on a 32-unit grid, drawn in currentColor so they follow the text colour of the
// control they sit in. Same style as the start card's shape drawings (empty-start.js). Every icon is decorative
// (aria-hidden); the control's own text or aria-label names it.
// The layout code places icons through numbered slots (<span class="sh-slot" data-icon-slot="N">, see
// docs/STUDIO-LAYOUT.md). A replacement icon can still be dropped into one slot from CSS alone:
//   .sh-slot[data-icon-slot="12"] svg { display: none }
//   .sh-slot[data-icon-slot="12"] { background: url(branding/icons/import.svg) center / contain no-repeat }
(() => {
  const draw = (d) =>
    '<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.2" ' +
    'stroke-linecap="round" stroke-linejoin="round">' +
    d +
    '</svg>';
  const paths = {
    panel: '<rect x="4" y="6" width="24" height="20" rx="3"/><path d="M12 6v20"/>',
    undo: '<path d="M12 9l-6 6 6 6"/><path d="M6 15h13a6 6 0 0 1 0 12h-4"/>',
    redo: '<path d="M20 9l6 6-6 6"/><path d="M26 15H13a6 6 0 0 0 0 12h4"/>',
    help: '<circle cx="16" cy="16" r="12"/><path d="M12.5 12.5a3.5 3.5 0 1 1 5 3.2c-1.1.6-1.5 1.3-1.5 2.3v.5"/><path d="M16 22.5v.01"/>',
    chevron: '<path d="M10 13l6 6 6-6"/>',
    import: '<path d="M16 5v14"/><path d="M10 13l6 6 6-6"/><path d="M6 21v5h20v-5"/>',
    export: '<path d="M16 19V5"/><path d="M10 11l6-6 6 6"/><path d="M6 21v5h20v-5"/>',
    combine: '<rect x="5" y="5" width="14" height="14" rx="2.5"/><rect x="13" y="13" width="14" height="14" rx="2.5"/>',
    cut: '<circle cx="9" cy="23" r="3.5"/><circle cx="23" cy="23" r="3.5"/><path d="M11.4 20.4L24 5"/><path d="M20.6 20.4L8 5"/>',
    watertight: '<path d="M16 4c5 6.4 8 10.9 8 15a8 8 0 0 1-16 0c0-4.1 3-8.6 8-15z"/><path d="M12.5 19.5l2.5 2.5 4.5-5"/>',
    image: '<rect x="4" y="6" width="24" height="20" rx="3"/><circle cx="11.5" cy="12.5" r="2.5"/><path d="M4 22l7-7 5 5 4-4 8 8"/>',
    text: '<path d="M7 9V6h18v3"/><path d="M16 6v20"/><path d="M12 26h8"/>',
    depth: '<path d="M4 11l12-6 12 6-12 6z"/><path d="M4 17l12 6 12-6"/><path d="M4 23l12 6 12-6"/>',
    size: '<path d="M19 5h8v8"/><path d="M27 5l-9 9"/><path d="M13 27H5v-8"/><path d="M5 27l9-9"/>',
    reset: '<path d="M6 6v7h7"/><path d="M6.8 13A10 10 0 1 1 9 22.5"/>',
    compare: '<rect x="4" y="6" width="24" height="20" rx="3"/><path d="M16 3v26"/>',
    check: '<path d="M7 16.5l6 6L25 10"/>',
    warning: '<path d="M16 5L29 27H3z"/><path d="M16 13v6"/><path d="M16 23v.01"/>',
    progress: '<path d="M16 4a12 12 0 1 1-12 12"/>',
    shape: '<path d="M16 4l11 6v12l-11 6-11-6V10z"/><path d="M5 10l11 6 11-6"/><path d="M16 16v12"/>',
    photos: '<rect x="4" y="6" width="24" height="20" rx="3"/><circle cx="11.5" cy="12.5" r="2.5"/><path d="M4 22l7-7 5 5 4-4 8 8"/>',
    camera: '<path d="M4 11a3 3 0 0 1 3-3h3l2-3h8l2 3h3a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z"/><circle cx="16" cy="17" r="5"/>',
    files: '<path d="M8 4h11l7 7v17H8z"/><path d="M19 4v7h7"/><path d="M12 17h10M12 22h7"/>',
    // Patch and tag backing shapes. Follow outline keeps a small design mark so the outline has something to follow.
    patchOutline: '<path d="M11 6c3 0 4 3 5 3s2-3 5-3c4 0 6 4 5 8-1 5-6 9-10 12C12 23 7 19 6 14c-1-4 1-8 5-8z"/><circle cx="16" cy="15" r="2"/>',
    patchRect: '<rect x="4" y="8" width="24" height="16" rx="0.5"/>',
    patchRounded: '<rect x="4" y="8" width="24" height="16" rx="5"/>',
    patchCircle: '<circle cx="16" cy="16" r="11"/>',
    patchOval: '<ellipse cx="16" cy="16" rx="12" ry="8"/>',
    patchShield: '<path d="M16 4l10 4v7c0 6-4.5 10.5-10 13C10.5 25.5 6 21 6 15V8z"/>',
    backing: '<path d="M4 20l12 6 12-6-12-6z"/><path d="M11 13.5V9h10v4.5"/><path d="M16 6v3"/>',
  };
  const icons = {};
  for (const [name, d] of Object.entries(paths)) icons[name] = draw(d);
  globalThis.CaviotIcons = Object.freeze(icons);
})();
