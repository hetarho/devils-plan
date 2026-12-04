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
function setAttr(el, name, value) {
  const text = String(value);
  if (el.getAttribute(name) !== text) el.setAttribute(name, text);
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
  const edgeMark = graphic('line', { visibility: 'hidden' });
  const cornerMark = graphic('circle', { r: 4, visibility: 'hidden' });
  marks.append(edgeMark, cornerMark);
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
  let current, selected = -1, activeDrag, pendingPose, sending = false, latest, shownSet, shownModel, shownBoard;
  const tileNodes = [];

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
    if (piece === selected) return;
    selected = piece;
    draw();
  }
  function point(event, inverse) {
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
  }
  function drawPiece(el, pose) {
    setAttr(el, 'transform', 'translate(' + pose.x + ' ' + pose.y + ') rotate(' + pose.angle + ')');
    setAttr(el.lastElementChild, 'transform', 'rotate(' + (-pose.angle - (portrait ? 90 : 0)) + ')');
  }
  function drawHandle(board, piece, { x, y, angle }) {
    // Anchor the handle in the piece's own frame. It stays on the bench near an outer edge.
    const radius = Math.max(...piece.outline.map(([a,b]) => Math.hypot(a,b))) + 16;
    const direction = (angle - 90) * Math.PI / 180;
    const hx = Math.max(14, Math.min(board.width - 14, x + radius * Math.cos(direction)));
    const hy = Math.max(14, Math.min(board.height - 14, y + radius * Math.sin(direction)));
    for (const circle of [hit, knob]) { setAttr(circle, 'cx', hx); setAttr(circle, 'cy', hy); }
    setAttr(arrow, 'x', hx); setAttr(arrow, 'y', hy);
    setAttr(stem, 'x1', x + (hx - x) * .76); setAttr(stem, 'y1', y + (hy - y) * .76);
    setAttr(stem, 'x2', hx); setAttr(stem, 'y2', hy);
  }
  function drawMark(mark) {
    const [a,b] = mark?.points ?? [];
    setAttr(edgeMark, 'visibility', b ? 'visible' : 'hidden');
    setAttr(cornerMark, 'visibility', a && !b ? 'visible' : 'hidden');
    if (b) {
      setAttr(edgeMark, 'x1', a[0]); setAttr(edgeMark, 'y1', a[1]);
      setAttr(edgeMark, 'x2', b[0]); setAttr(edgeMark, 'y2', b[1]);
    } else if (a) {
      setAttr(cornerMark, 'cx', a[0]); setAttr(cornerMark, 'cy', a[1]);
    }
  }
  function draw() {
    const board = bench();
    if (!board) return;
    const preview = activeDrag?.preview;
    const overlay = preview ?? pendingPose;
    const movingPiece = preview ? selected : pendingPose?.piece;
    for (const piece of board.pieces) {
      const el = tileNodes[piece.piece];
      drawPiece(el, piece.piece === movingPiece ? overlay : piece);
      setAttr(el, 'aria-pressed', piece.piece === selected);
      setAttr(el, 'tabindex', board.locked ? -1 : 0);
    }
    const piece = board.pieces[selected];
    const enabled = piece && !board.locked;
    left.disabled = right.disabled = !enabled;
    const selection = piece ? '조각 ' + (selected + 1) : '조각을 선택하세요';
    if (hint.textContent !== selection) hint.textContent = selection;
    handle.style.display = enabled ? '' : 'none';
    if (enabled) drawHandle(board, piece, movingPiece === selected ? overlay : piece);
    drawMark(preview?.mark);
  }

  function render(view) {
    current = view;
    const board = bench();
    const explanation = view.rules + ' ' + instructions;
    if (ruleText.textContent !== explanation) ruleText.textContent = explanation;
    const boardKey = JSON.stringify(view.boards);
    if (shownBoard !== boardKey) {
      shownBoard = boardKey;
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
    if (!colors.childElementCount) {
      colors.append(...board.sets.map(({label,tone}, set) => {
        const tab = button(label, () => send({ type:'panel', set }));
        tab.dataset.tone = tone;
        return tab;
      }));
    }
    for (const [set, tab] of Array.from(colors.children).entries()) {
      setAttr(tab, 'aria-pressed', set === board.set);
      tab.disabled = board.locked;
    }
    if (shownSet !== board.set || !tileNodes.length) {
      selected = -1; shownSet = board.set;
      svg.dataset.tone = board.sets[board.set].tone;
      tileNodes.length = 0;
      tiles.replaceChildren(...board.pieces.map(({piece, outline}) => {
        const tile = graphic('g', { class:'sym-piece', role:'button', 'data-piece':piece,
          'aria-label': board.sets[board.set].label + ' 조각 ' + (piece + 1) });
        tile.append(graphic('polygon',{points:outline.map(p => p.join(',')).join(' ')}));
        const label = graphic('text',{'text-anchor':'middle',dy:'.35em','pointer-events':'none'});
        label.textContent = piece + 1; tile.append(label);
        tileNodes[piece] = tile;
        return tile;
      }));
      fitBoard();
    } else draw();
  }
  function update(view) {
    if (activeDrag && view.bench?.set === shownSet && !view.bench.locked) { latest = view; return; }
    if (activeDrag) {
      stopDrag();
      latest = undefined;
    }
    if (pendingPose && (view.bench?.set !== pendingPose.set || view.bench.locked)) pendingPose = undefined;
    const key = JSON.stringify([view.bench, view.help, view.boards, view.phase]);
    if (key !== shownModel) { shownModel = key; render(view); }
    else current = view;
  }
  async function send(action) {
    if (!playable() || activeDrag) return;
    sending = true;
    if (action.type === 'pose') {
      pendingPose = action;
      applyLatest();
      draw();
    }
    try { await onPlay(null, current.turn, action); }
    finally {
      pendingPose = undefined;
      sending = false;
      draw();
    }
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
    if (playable() && !activeDrag && selected >= 0) void pose(preview({ angle:bench().pieces[selected].angle + by }, false));
  }
  function applyLatest() {
    if (!latest) return;
    const view = latest;
    latest = undefined;
    update(view);
  }
  function stopDrag() {
    const { pointerId, frame } = activeDrag;
    activeDrag = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (svg.hasPointerCapture(pointerId)) svg.releasePointerCapture(pointerId);
    svg.classList.remove('is-dragging');
  }
  function cancelDrag() {
    if (!activeDrag) return;
    stopDrag();
    applyLatest();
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
    const inverse = plane.getScreenCTM()?.inverse();
    if (!inverse) return;
    if (tile) choose(Number(tile.dataset.piece));
    const origin = bench().pieces[selected];
    if (!origin) return;
    const held = tileNodes[selected];
    if (held !== tiles.lastElementChild) tiles.append(held);
    held.focus({preventScroll:true});
    const start = point(event, inverse);
    activeDrag = { pointerId:event.pointerId, origin, start, rotating, moved:false, samples:[], frame:undefined };
    svg.setPointerCapture(event.pointerId);
    svg.classList.add('is-dragging');
    event.preventDefault();
  });
  function dragPose(drag) {
    const { origin, start, rotating, samples } = drag;
    const sample = samples.at(-1);
    const inverse = plane.getScreenCTM()?.inverse();
    if (!inverse) return;
    const at = point(sample, inverse);
    if (!drag.moved) {
      // Detect the first meaningful movement even when the pointer returned before this frame.
      const farEnough = p => Math.hypot(p.x - start.x, p.y - start.y) >= 1;
      drag.moved = farEnough(at) || samples.some(event => farEnough(point(event, inverse)));
    }
    samples.length = 0;
    if (!drag.moved) return;
    const change = rotating ? { angle:origin.angle + (Math.atan2(at.y-origin.y,at.x-origin.x) - Math.atan2(start.y-origin.y,start.x-origin.x)) * 180 / Math.PI }
      : { x:origin.x + at.x-start.x, y:origin.y + at.y-start.y };
    return preview(change, !sample.shiftKey);
  }
  svg.addEventListener('pointermove', event => {
    const drag = activeDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.samples.push(event);
    if (drag.frame !== undefined) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = undefined;
      const pose = dragPose(drag);
      if (!pose) return;
      drag.preview = pose;
      drawPiece(tileNodes[selected], pose);
      drawHandle(bench(), drag.origin, pose);
      drawMark(pose.mark);
    });
  });
  svg.addEventListener('pointerup', event => {
    if (activeDrag?.pointerId !== event.pointerId) return;
    activeDrag.samples.push(event);
    const candidate = dragPose(activeDrag);
    if (!candidate) { cancelDrag(); return; }
    stopDrag();
    void pose(candidate);
  });
  function pointerCancelled(event) {
    if (activeDrag?.pointerId === event.pointerId) cancelDrag();
  }
  svg.addEventListener('pointercancel', pointerCancelled);
  svg.addEventListener('lostpointercapture', pointerCancelled);
  svg.addEventListener('keydown', event => {
    if (activeDrag) {
      if (event.key === 'Escape') { event.preventDefault(); cancelDrag(); }
      return;
    }
    const el = event.target.closest('[data-piece]');
    if (!el || !playable()) return;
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
  return { update, destroy() {
    resize.disconnect();
    if (activeDrag) stopDrag();
    current = latest = undefined;
    info.remove();
    target.replaceChildren();
  } };
}
