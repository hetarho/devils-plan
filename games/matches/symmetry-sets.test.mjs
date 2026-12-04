import assert from 'node:assert/strict';
import test from 'node:test';
import { SYMMETRY_SETS, SET_RULES } from './symmetry-sets.mjs';
import { BENCH, judge } from '../../public/symmetry-rules.js';

function measures(outline) {
  const angles = [], lengths = [], widths = [];
  for (const [i,b] of outline.entries()) {
    const a = outline[(i + outline.length - 1) % outline.length], c = outline[(i+1) % outline.length];
    const ux = b[0]-a[0], uy = b[1]-a[1], vx = c[0]-b[0], vy = c[1]-b[1];
    const len = Math.hypot(ux,uy);
    angles.push(Math.round((180 - Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy)*180/Math.PI)*100)/100);
    lengths.push(Math.round(len*100)/100);
    const projections = outline.map(([x,y]) => (x*uy-y*ux)/len);
    widths.push(Math.max(...projections)-Math.min(...projections));
  }
  return {angles,lengths,width:Math.min(...widths)};
}

test('nine authored sets have legal solutions, distinct cuts and increasing angle/edge diversity', () => {
  let previousMaximum = 0;
  for (const [color,sets] of Object.entries(SYMMETRY_SETS)) {
    assert.equal(sets.length,SET_RULES.variants);
    const counts = [];
    const outlines = new Set();
    for (const set of sets) {
      assert.equal(set.pieces.length, SET_RULES.pieces);
      const pieces = set.pieces.map(p => ({outline:p.outline, ...p.home}));
      assert.equal(judge(pieces).ok,true,set.id);
      for (const {outline} of pieces) {
        const diameter = Math.max(...outline.flatMap(a => outline.map(b => Math.hypot(a[0]-b[0], a[1]-b[1]))));
        assert.ok(diameter < Math.min(BENCH.width, BENCH.height)/2, set.id + ' starting slot');
      }
      const measuresByPiece = pieces.map(p => measures(p.outline));
      const allAngles = measuresByPiece.flatMap(p => p.angles);
      const allLengths = measuresByPiece.flatMap(p => p.lengths);
      counts.push(new Set(allAngles).size+new Set(allLengths).size);
      outlines.add(JSON.stringify(measuresByPiece));
      for (const m of measuresByPiece) assert.ok(m.width >= SET_RULES.minWidth,set.id + ' width ' + m.width);
      if (color==='blue') for (const [i,m] of measuresByPiece.entries()) {
        const others = measuresByPiece.filter((_,j)=>j!==i).flatMap(p=>p.angles);
        for (const a of m.angles) assert.ok(a===90 || others.some(b => Math.abs(b-a)<.02 || Math.abs(b+a-180)<.02),set.id);
      }
      if (color==='green') {
        assert.ok(measuresByPiece.filter(p=>Math.min(...p.angles)<SET_RULES.pointed).length>=2,set.id);
        assert.ok(pieces.every(p=>!judge([p]).ok),set.id);
        assert.ok(allAngles.some(a=>a>180),set.id);
      }
    }
    assert.equal(outlines.size,sets.length);
    assert.ok(Math.min(...counts)>previousMaximum, color + ' diversity ' + counts + ' vs ' + previousMaximum);
    previousMaximum = Math.max(...counts);
  }
});
