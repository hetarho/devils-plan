import { fitPose, snap, SYMMETRY_LIMITS as limits } from './symmetry-rules.js';
import { createInfo } from './play-info.js';

function node(tag, className, content) {
  const el = document.createElement(tag);
  el.className = className;
  if (content) el.textContent = content;
  return el;
}
function graphic(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}
function button(label, action) {
  const el = node('button', 'sym-button', label);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}

const instructions = '조각을 끌어 옮기고 둥근 손잡이로 원하는 만큼 돌리세요. 키보드는 방향키로 이동하고 Q·E로 회전해요. 키와 Shift를 함께 누르면 조금씩 조절해요. Shift를 누른 채 끌면 자동 맞춤을 잠시 끌 수 있어요.';
export function createSymmetryView(target, onPlay) {
  const panel = node('section', 'match-panel sym-panel');
  const head = node('div', 'match-head sym-head');
  const colors = node('div', 'sym-colors');
  colors.setAttribute('role', 'group');
  colors.setAttribute('aria-label', '조각 색상');
  const rules = node('details', 'sym-rules');
  const ruleText = node('p', '');
  rules.append(node('summary', '', '대칭 퍼즐 규칙'), ruleText);
  const table = node('div', 'match-table sym-table');
  const svg = graphic('svg', { class: 'sym-board', role: 'group', 'aria-label': '내 조각 작업대' });
  const defs = graphic('defs');
  const finish = graphic('linearGradient', { id: 'sym-tile-finish', x2: '.8', y2: '1' });
  finish.append(graphic('stop', { offset: '0', 'stop-color': 'var(--light)' }),
    graphic('stop', { offset: '.55', 'stop-color': 'var(--tile)' }),
    graphic('stop', { offset: '1', 'stop-color': 'var(--shade)' }));
  defs.append(finish);
  const plane = graphic('g', { class: 'sym-plane' });
  const tiles = graphic('g'), marks = graphic('g', { class: 'sym-snap', 'pointer-events': 'none' });
  const handle = graphic('g', { class: 'sym-handle', 'aria-label': '선택한 조각 회전 손잡이' });
  const stem = graphic('line', { 'pointer-events': 'none' });
  const knob = graphic('circle', { r: 12 });
  const hit = graphic('circle', { r: 24, fill: 'transparent', stroke: 'none' });
  const arrow = graphic('text', { 'text-anchor': 'middle', dy: '.34em', 'pointer-events': 'none' });
  arrow.textContent = '↻';
  handle.append(stem, hit, knob, arrow);
  plane.append(tiles, marks, handle);
  svg.append(defs, plane);
  table.append(svg);
  const dock = node('div', 'match-dock sym-dock'), turns = node('div', 'sym-turns');
  const left = button('↶', () => turn(-limits.turnStep)), right = button('↷', () => turn(limits.turnStep));
  left.setAttribute('aria-label', '선택한 조각 왼쪽으로 15도 회전'); right.setAttribute('aria-label', '선택한 조각 오른쪽으로 15도 회전');
  const hint = node('span', 'sym-selection', '조각을 선택하세요');
  turns.append(left, hint, right);
  const feedback = node('p', 'sym-feedback');
  feedback.setAttribute('role', 'status');
  const buzz = button('버저 누르기', () => send({ type: 'buzz' }));
  buzz.classList.add('sym-buzzer');
  head.append(feedback);
  dock.append(colors, turns, buzz);
  panel.append(head, table, dock);
  target.replaceChildren(panel);
  const info = createInfo(panel);
  let current, selected = -1, activeDrag, sending = false, latest, shownSet, shownModel, shownBoard;

  const bench = () => current?.bench;
  let portrait = false;
  function fitBoard() {
    const board = bench();
    if (!board) return;
    portrait = table.clientHeight > table.clientWidth * 1.15;
    const { width, height } = board;
    svg.setAttribute('viewBox', portrait ? '0 0 ' + height + ' ' + width : '0 0 ' + width + ' ' + height);
    svg.style.setProperty('--bench-ratio', portrait ? height / width : width / height);
    plane.setAttribute('transform', portrait ? 'translate(' + height + ' 0) rotate(90)' : '');
    draw();
  }
  const resize = new ResizeObserver(fitBoard);
  resize.observe(table);
  const playable = () => bench() && !bench().locked && !sending;
  function choose(piece) {
    selected = piece;
    draw();
  }
  function point(event) {
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(plane.getScreenCTM().inverse());
  }
  function draw() {
    const board = bench();
    if (!board) return;
    const preview = activeDrag?.preview;
    for (const el of tiles.children) {
      const i = Number(el.dataset.piece);
      const p = i === selected && preview ? preview : board.pieces[i];
      el.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ') rotate(' + p.angle + ')');
      el.lastElementChild.setAttribute('transform', 'rotate(' + (-p.angle - (portrait ? 90 : 0)) + ')');
      el.setAttribute('aria-pressed', String(i === selected));
      el.setAttribute('tabindex', board.locked ? '-1' : '0');
    }
    const p = board.pieces[selected];
    const enabled = p && !board.locked;
    left.disabled = right.disabled = !enabled;
    hint.textContent = p ? '조각 ' + (selected + 1) : '조각을 선택하세요';
    handle.style.display = enabled ? '' : 'none';
    if (enabled) {
      const { x, y, angle } = preview ?? p;
      // Anchor the handle in the piece's own frame. It stays on the bench near an outer edge.
      const radius = Math.max(...p.outline.map(([a,b]) => Math.hypot(a,b))) + 16;
      const direction = (angle - 90) * Math.PI / 180;
      const hx = Math.max(14, Math.min(board.width - 14, x + radius * Math.cos(direction)));
      const hy = Math.max(14, Math.min(board.height - 14, y + radius * Math.sin(direction)));
      for (const circle of [hit, knob]) { circle.setAttribute('cx', hx); circle.setAttribute('cy', hy); }
      arrow.setAttribute('x', hx); arrow.setAttribute('y', hy);
      const sx = x + (hx - x) * .76, sy = y + (hy - y) * .76;
      for (const [key,v] of Object.entries({ x1:sx, y1:sy, x2:hx, y2:hy })) stem.setAttribute(key,v);
    }
    marks.replaceChildren();
    if (preview?.mark) {
      const [a,b] = preview.mark.points;
      marks.append(b ? graphic('line',{x1:a[0],y1:a[1],x2:b[0],y2:b[1]}) : graphic('circle',{cx:a[0],cy:a[1],r:4}));
    }
  }

  function render(view) {
    current = view;
    const board = bench();
    const explanation = view.rules + ' ' + instructions;
    if (ruleText.textContent !== explanation) ruleText.textContent = explanation;
    if (shownBoard !== JSON.stringify(view.boards)) {
      shownBoard = JSON.stringify(view.boards);
      const record = node('ul', 'match-results');
      for (const entry of view.boards[0].cells) record.append(node('li', '', entry.text + ' · ' + entry.detail));
      info.replaceChildren(rules, node('h3', '', view.boards[0].label), record);
    }
    if (!board) {
      table.hidden = dock.hidden = true; head.hidden = false;
      feedback.textContent = '참가자들이 대칭 퍼즐을 조립하고 있어요.'; feedback.hidden = false;
      return;
    }
    table.hidden = head.hidden = dock.hidden = false;
    buzz.hidden = turns.hidden = board.locked;
    const message = view.help === view.rules ? '조각을 끌어 옮기고 둥근 손잡이로 돌리세요.' : view.help;
    if (feedback.textContent !== message) feedback.textContent = message;
    feedback.hidden = false;
    if (shownSet !== board.set || !tiles.children.length) {
      selected = -1; shownSet = board.set;
      fitBoard();
      svg.dataset.tone = board.sets[board.set].tone;
      colors.replaceChildren(...board.sets.map(({label,tone}, set) => {
        const tab = button(label, () => send({ type:'panel', set }));
        tab.dataset.tone = tone;
        tab.setAttribute('aria-pressed', String(set === board.set));
        return tab;
      }));
      tiles.replaceChildren(...board.pieces.map(({piece, outline}) => {
        const tile = graphic('g', { class:'sym-piece', role:'button', tabindex:'0', 'data-piece':piece,
          'aria-label': board.sets[board.set].label + ' 조각 ' + (piece + 1) });
        tile.append(graphic('polygon',{points:outline.map(p => p.join(',')).join(' ')}));
        const label = graphic('text',{'text-anchor':'middle',dy:'.35em','pointer-events':'none'});
        label.textContent = piece + 1; tile.append(label);
        return tile;
      }));
    }
    for (const tab of colors.children) tab.disabled = board.locked;
    draw();
  }
  function update(view) {
    if (activeDrag && view.bench?.set === shownSet && !view.bench.locked) { latest = view; return; }
    if (activeDrag) cancelDrag();
    const key = JSON.stringify([view.bench, view.help, view.boards, view.phase]);
    if (key !== shownModel) { shownModel = key; render(view); }
    else current = view;
  }
  async function send(action) {
    if (!playable() || activeDrag) return;
    sending = true;
    try { await onPlay(null, current.turn, action); }
    finally { sending = false; draw(); }
  }
  function pose(p) {
    return send({ type:'pose', set:bench().set, piece:selected, x:p.x, y:p.y, angle:p.angle });
  }
  function preview(change, assist) {
    const pieces = bench().pieces.slice();
    pieces[selected] = { ...pieces[selected], ...change };
    return assist ? snap(pieces, selected) : fitPose(pieces[selected]);
  }
  function turn(by) {
    if (playable() && selected >= 0) void pose(preview({ angle:bench().pieces[selected].angle + by }, false));
  }
  function cancelDrag() {
    if (!activeDrag) return;
    const { pointerId } = activeDrag;
    activeDrag = undefined;
    if (svg.hasPointerCapture(pointerId)) svg.releasePointerCapture(pointerId);
    svg.classList.remove('is-dragging');
    if (latest) { const view = latest; latest = undefined; update(view); }
    draw();
  }
  svg.addEventListener('focusin', event => {
    const tile = event.target.closest('[data-piece]');
    if (tile && !activeDrag) choose(Number(tile.dataset.piece));
  });
  svg.addEventListener('pointerdown', event => {
    if (!playable() || activeDrag || event.button !== 0) return;
    const tile = event.target.closest('[data-piece]'), rotating = handle.contains(event.target);
    if (!tile && !rotating) { choose(-1); return; }
    if (tile) { choose(Number(tile.dataset.piece)); tiles.append(tile); tile.focus({preventScroll:true}); }
    const origin = bench().pieces[selected], at = point(event);
    activeDrag = { pointerId:event.pointerId, origin, start:at, rotating, moved:false };
    svg.setPointerCapture(event.pointerId);
    svg.classList.add('is-dragging');
    event.preventDefault();
  });
  function move(event) {
    if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;
    const { origin, start, rotating } = activeDrag, at = point(event);
    if (!activeDrag.moved && Math.hypot(at.x-start.x,at.y-start.y) < 1) return;
    activeDrag.moved = true;
    const change = rotating ? { angle:origin.angle + (Math.atan2(at.y-origin.y,at.x-origin.x) - Math.atan2(start.y-origin.y,start.x-origin.x)) * 180 / Math.PI }
      : { x:origin.x + at.x-start.x, y:origin.y + at.y-start.y };
    activeDrag.preview = preview(change, !event.shiftKey);
    draw();
  }
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerup', event => {
    if (activeDrag?.pointerId !== event.pointerId) return;
    move(event);
    const candidate = activeDrag.preview;
    cancelDrag();
    if (candidate && playable()) void pose(candidate);
  });
  svg.addEventListener('pointercancel', cancelDrag);
  svg.addEventListener('lostpointercapture', event => { if (activeDrag?.pointerId === event.pointerId) cancelDrag(); });
  svg.addEventListener('keydown', event => {
    const el = event.target.closest('[data-piece]');
    if (!el || !playable()) return;
    if (event.key === 'Escape') { cancelDrag(); return; }
    const minor = event.shiftKey, step = minor ? limits.fineMove : limits.moveStep;
    const p = bench().pieces[Number(el.dataset.piece)];
    const shift = (dx,dy) => ({ x:p.x+(portrait ? dy : dx), y:p.y+(portrait ? -dx : dy) });
    const actions = { ArrowLeft:shift(-step,0), ArrowRight:shift(step,0), ArrowUp:shift(0,-step), ArrowDown:shift(0,step),
      q:{angle:p.angle-(minor ? limits.fineTurn : limits.turnStep)}, e:{angle:p.angle+(minor ? limits.fineTurn : limits.turnStep)} };
    const change = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!change && !['Enter',' '].includes(event.key)) return;
    event.preventDefault(); choose(p.piece);
    if (change) void pose(preview(change, !minor));
  });
  return { update, destroy() { resize.disconnect(); cancelDrag(); info.remove(); target.replaceChildren(); } };
}
