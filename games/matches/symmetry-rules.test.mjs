import test from 'node:test';
import assert from 'node:assert/strict';
import { BENCH, SYMMETRY_LIMITS as limits, judge, joinedGroups, snap } from '../../public/symmetry-rules.js';

const polygon = (outline, x = 0, y = 0, angle = 0) => ({ outline, x, y, angle });
const square = [[0,0],[100,0],[100,100],[0,100]];
const tile = (x,y) => polygon(square,x,y);

test('fold the entire footprint including holes, ignoring asymmetric seams and global pose', () => {
  const left = [[0,0],[20,0],[40,10],[10,20],[30,40],[0,40]];
  const right = [[20,0],[60,0],[60,40],[30,40],[10,20],[40,10]];
  for (const angle of [0, 13.27, 37, 89.99, 228, 359.9]) {
    assert.equal(judge([polygon(left,112,91,angle), polygon(right,112,91,angle)]).ok, true);
  }
  const frame = [
    [[0,0],[60,0],[60,10],[0,10]], [[0,30],[60,30],[60,40],[0,40]],
    [[0,10],[10,10],[10,30],[0,30]], [[50,10],[60,10],[60,30],[50,30]],
  ].map(p => polygon(p, 91, 147, 29));
  assert.equal(judge(frame).ok, true);
  assert.equal(judge([tile(0,0),tile(100,0),tile(100,100),tile(200,100)]).reason,'asymmetric');
  assert.equal(judge([tile(0,0),tile(100,100)]).reason,'apart');
});

test('the same face-up pieces can make two different winning silhouettes', () => {
  const triangle = [[0,0],[80,0],[0,80]];
  const first = polygon(triangle,100,100);
  assert.equal(judge([first, polygon(triangle,180,180,180)]).ok, true); // square
  assert.equal(judge([first, polygon(triangle,100,100,90)]).ok, true); // triangle
});

test('contact, gap and pairwise overlap limits are inclusive in bench coordinates', () => {
  for (const offset of [-.0001,0,.0001]) {
    const pair = [tile(0,0),tile(100+limits.gap+offset,0)];
    assert.equal(judge(pair).ok, offset <= 0);
    const depth = limits.overlap * 200 + offset;
    assert.equal(judge([tile(0,0), tile(100-depth,0)]).ok, offset <= 0);
    // A staggered joint is connected once its projected contact length reaches the minimum.
    assert.equal(joinedGroups([tile(0,0),tile(100,100-limits.contact-offset)]).length === 1, offset >= 0);
  }
});

test('reflected-area tolerance accepts the boundary but rejects excess', () => {
  // A symmetric 17,000-unit house loses equal area from each wall. Two left notches
  // and one right notch share their centroid height but none meets its own reflection.
  const atLimit = 17000 * limits.mirror / (1+limits.mirror) / 40;
  for (const relative of [.9999,1,1.0001]) {
    const d = atLimit * relative;
    const house = [[0,0],[50,-20],[100,0],[100,40],[100-d,40],[100-d,60],[100,60],[100,160],[0,160],
      [0,75],[d,75],[d,65],[0,65],[0,35],[d,35],[d,25],[0,25]];
    for (const angle of [0, 10.77, 37.695, 81.125, 271.2]) {
      assert.equal(judge([polygon(house,150,100,angle)]).ok, relative <= 1);
    }
  }
});

test('oblique edges snap without a target pose and distant pieces stay put', () => {
  const top = polygon([[0,0],[75,0],[0,85]],125,120,32);
  const bottom = polygon([[75,0],[75,85],[0,85]],126,122,33);
  const snapped = snap([top,bottom],1);
  assert.equal(snapped.mark.kind,'edge');
  assert.equal(judge([top,{...bottom,...snapped}]).ok,true);
  const far = {...bottom,x:BENCH.width-110,y:200};
  assert.deepEqual(snap([top,far],1), {x:far.x,y:far.y,angle:far.angle});
});
