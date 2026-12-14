'use strict';
/* Worker for the Combine STLs editor: import (auto-watertight), cut and merge. See piece-ops.js. */
self.window = self;
importScripts('mesh-core.js', 'mesh-repair.js', 'vendor/earcut.js', 'template-core.js', 'custom-template.js', 'watertight.js', 'piece-ops.js');
const meshTransfer = (m) => [m.positions.buffer, m.indices.buffer];
self.onmessage = async ({ data }) => {
  const id = data.id,
    progress = (message) => postMessage({ id, progress: message });
  try {
    progress('Loading geometry');
    // Import still works without the library: the pure-JS repair closes most files on its own.
    const M = data.type === 'import' ? await Watertight.loadManifold().catch(() => null) : await Watertight.loadManifold();
    if (data.type === 'import') {
      progress('Making it watertight');
      const piece = PieceOps.importPiece(M, data.buffer, { maxTriangles: data.maxTriangles });
      postMessage({ id, piece }, meshTransfer(piece));
      return;
    }
    if (data.type === 'cut') {
      progress('Cutting');
      const pieces = PieceOps.cutPiece(M, data.piece, data);
      postMessage({ id, pieces, missed: !!pieces.missed }, pieces.flatMap(meshTransfer));
      return;
    }
    if (data.type === 'merge') {
      progress('Combining');
      const piece = PieceOps.mergePieces(M, data.pieces, data);
      postMessage({ id, piece }, meshTransfer(piece));
      return;
    }
    throw Error('Unknown job.');
  } catch (error) {
    postMessage({ id, error: error?.message || String(error) });
  }
};
