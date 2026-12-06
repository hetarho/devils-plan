import { randomSource } from '../toolkit.mjs';
import { BENCH, fitPose, joinedGroups, judge, normalAngle, placedOutline } from '../../public/symmetry-rules.js';
import { racePlayers, raceAdvance, raceBoard, seatOf, finishSeat, leaveRace, symmetryCourses } from './workbench-pieces.mjs';
import { SYMMETRY_SETS } from './symmetry-sets.mjs';

const colors = [
  { label: '파랑', tone: 'blue' }, { label: '빨강', tone: 'red' }, { label: '초록', tone: 'mint' },
];
const help = '같은 색 조각 네 개를 돌려 변끼리 붙이세요. 한 선을 따라 접으면 양쪽이 포개지는 모양을 세 색 모두 만들고 버저를 누르세요. 조각은 뒤집을 수 없어요.';
const unfinished = '아직 통과가 아니에요. 세 가지 모양을 다시 살펴보세요.';

function create(options) {
  const random = randomSource(options.seed);
  const sets = Object.values(SYMMETRY_SETS).map(bank => random.pick(bank));
  const deal = sets.map(({ pieces }) => {
    const slots = random.shuffle([0, 1, 2, 3]);
    return pieces.map(({ outline }, index) => {
      const slot = slots[index], angle = random.int(0, 359);
      const points = placedOutline({ outline, x: 0, y: 0, angle });
      const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      return { x: BENCH.width * (.25 + (slot % 2) / 2) - (Math.min(...xs) + Math.max(...xs)) / 2,
        y: BENCH.height * (.25 + Math.floor(slot / 2) / 2) - (Math.min(...ys) + Math.max(...ys)) / 2, angle };
    });
  });
  const game = racePlayers(options, () => ({ panel: 0, work: deal.map(poses => poses.map(p => ({ ...p }))), botMoves: 0 }), symmetryCourses);
  return { ...game, sets };
}

function assembled(game, player, set) {
  return game.sets[set].pieces.map(({ outline }, piece) => ({ piece, outline, ...player.work[set][piece] }));
}

const progress = game => player => game.sets.reduce((score, _, set) => {
  const pieces = assembled(game, player, set);
  return score + (judge(pieces).ok ? 100 : 0) + Math.max(...joinedGroups(pieces).map(group => group.length)) - 1;
}, 0);

function buzz(game, player) {
  if (game.sets.every((_, i) => judge(assembled(game, player, i)).ok)) finishSeat(game, player, progress(game));
  else player.message = unfinished;
}

function view(game, id) {
  const player = seatOf(game, id);
  const common = { title: '대칭 퍼즐', phase: game.phase, round: 1, rules: help, help: player?.message ?? help,
    boards: [raceBoard(game, '조립 중')], groups: [] };
  if (!player) return common;
  const locked = game.phase !== 'work' || game.order.includes(id);
  return { ...common, ...(locked ? {} : { dueAt: game.dueAt }), bench: { ...BENCH, sets: colors,
    set: player.panel, pieces: assembled(game, player, player.panel), locked } };
}

function act(game, id, data, now, reject = () => false) {
  const player = seatOf(game, id);
  if (!player || !data || game.phase !== 'work' || game.order.includes(id)) return false;
  if (data.type === 'buzz') { buzz(game, player); return true; }
  const { set, piece, x, y, angle } = data;
  if (!Number.isInteger(set) || !game.sets[set]) return reject("화면에 표시된 색을 골라 주세요.");
  if (data.type === 'panel') { player.panel = set; return true; }
  if (data.type !== 'pose' || set !== player.panel || !Number.isInteger(piece) ||
      !game.sets[set].pieces[piece] || 'flip' in data || ![x, y, angle].every(Number.isFinite)) return reject('현재 색의 조각은 이동하거나 회전할 수 있어요.');
  player.work[set][piece] = fitPose({ outline: game.sets[set].pieces[piece].outline, x, y, angle: normalAngle(angle) });
  player.message = undefined;
  return true;
}

function botMove(game, player) {
  const count = game.sets[0].pieces.length;
  const set = Math.floor(player.botMoves / count), piece = player.botMoves % count;
  const { x, y, angle } = game.sets[set].pieces[piece].home;
  player.work[set][piece] = { x: BENCH.width / 2 + x, y: BENCH.height / 2 + y, angle };
  player.botMoves++;
  if (player.botMoves === count * game.sets.length) buzz(game, player);
}

export const symmetryMatch = { create, view, act,
  advance: (game, now) => raceAdvance(game, now, botMove, progress(game), symmetryCourses),
  leave: (game, id) => leaveRace(game, id, progress(game)),
};
