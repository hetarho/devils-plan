// Wall Go lab: plays one match with the real engine as the referee. Strategies see the fast core board of their
// own board (core.ts) and answer with one core turn; `engine:<level>` seats are moved by the engine's own bot.
import { isRejection } from '../../../packages/engine/src/types.ts';
import { chooser, direct, seeded, type GameLab, type MatchResult, type MatchSpec, type Random, type Strategy } from '../../kit.ts';
import { MOVE, SETUP, legalTurns, setupKinds, type Board, type Turn } from './core.ts';
import { act, actorId, engine, roomSeat, toBoard, type WallState } from './engine.ts';
import { expertTurn, placements, search } from './expert.ts';
import model from './model.ts';

export type WallStrategy = Strategy<Board, Turn>;
const LEVELS = ['beginner', 'easy', 'normal', 'hard', 'expert'];
/** A book placement is drawn from this many of the best cells by the expert's placement value. */
const BOOK_WIDTH = 8;

const turnKey = (turn: Turn): string =>
  turn.place !== undefined
    ? `P${String(turn.place)}k${String(turn.kind ?? -1)}`
    : `M${String(turn.from)}>${String(turn.to)}b${String(turn.brk ?? -1)}w${String(turn.wall)}`;

const randomStrategy: WallStrategy = {
  name: 'random',
  decide(board, { random }) {
    const turns = legalTurns(board);
    return turns[Math.floor(random() * turns.length)] as Turn;
  },
};
const coreExpert: WallStrategy = {
  name: 'core:expert',
  decide: (board, { random }) => expertTurn(board, random),
};

/**
 * Resolves a player spec: `engine:<level>` (the engine's own bot), `random`, `core:expert`, `core:rank?k=N`,
 * `choose?…` (a chooser over other specs, see the kit's chooser.ts), or `<file>[?key=value&…]` in strategies/.
 */
export async function player(spec: string): Promise<WallStrategy | { level: string }> {
  if (spec.startsWith('engine:')) {
    const level = spec.slice(7);
    if (!LEVELS.includes(level)) throw new Error(`unknown engine level ${level}`);
    return { level };
  }
  if (spec === 'random') return randomStrategy;
  if (spec.startsWith('split?')) {
    // one strategy on the three-seat first board, another on one-on-one boards: `split?trio=<spec>&duel=<spec>`
    // (a spec with its own `?` or `&` must be named in `sets`-style short form: use plain file names here)
    const params = new URLSearchParams(spec.slice(6));
    const [trio, duel] = (await Promise.all([player(params.get('trio') ?? 'core:expert'), player(params.get('duel') ?? 'core:expert')])) as [WallStrategy, WallStrategy];
    return {
      name: spec,
      decide(board, context) {
        const memo = (context.memo[board.seats === 3 ? 'trio' : 'duel'] ??= {}) as Record<string, unknown>;
        return (board.seats === 3 ? trio : duel).decide(board, { ...context, memo });
      },
    };
  }
  if (spec.startsWith('direct?')) {
    return { ...(await direct(lab, Object.fromEntries(new URLSearchParams(spec.slice(7))))), name: spec };
  }
  if (spec.startsWith('choose?')) {
    return { ...(await chooser(lab, Object.fromEntries(new URLSearchParams(spec.slice(7))))), name: spec };
  }
  if (spec === 'core:expert') return coreExpert;
  if (spec.startsWith('core:rank?')) {
    // the expert's k-th option by its exact three-turn value (k=1 is its own choice); placements as the expert
    const k = Number(new URLSearchParams(spec.slice(10)).get('k') ?? '1');
    return {
      name: spec,
      decide(board, { random }) {
        if (board.phase !== MOVE) return expertTurn(board, random);
        const ranked = search(board, board.turn, undefined, true).sort((a, b) => b.value - a.value);
        return (ranked[Math.min(k, ranked.length) - 1] as { turn: Turn }).turn;
      },
    };
  }
  if (spec.startsWith('core:mix?')) {
    // the expert, except that with probability p it plays its second option: a dial for "how much does a small
    // loss per decision cost over a game"
    const p = Number(new URLSearchParams(spec.slice(9)).get('p') ?? '0.3');
    return {
      name: spec,
      decide(board, { random }) {
        if (board.phase !== MOVE) return expertTurn(board, random);
        const ranked = search(board, board.turn, undefined, true).sort((a, b) => b.value - a.value);
        return (ranked[random() < p && ranked.length > 1 ? 1 : 0] as { turn: Turn }).turn;
      },
    };
  }
  const [file, query = ''] = spec.split('?');
  const module = (await import(new URL(`./strategies/${String(file)}.ts`, import.meta.url).href)) as {
    default: WallStrategy | ((params: Record<string, string>) => WallStrategy);
  };
  const made =
    typeof module.default === 'function'
      ? module.default(Object.fromEntries(new URLSearchParams(query)))
      : module.default;
  return { ...made, name: spec };
}

function bookPlacement(board: Board, random: Random): Turn {
  const kinds = setupKinds(board);
  const pool = placements(board, board.turn).slice(0, BOOK_WIDTH);
  return {
    kind: kinds[Math.floor(random() * kinds.length)] as number,
    place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell,
  };
}

async function play(spec: MatchSpec): Promise<MatchResult> {
  const seats = spec.players.length;
  const players = await Promise.all(spec.players.map(player));
  const infos = players.map((entry, index) =>
    'level' in entry
      ? { name: `p${String(index)}`, bot: true, botDifficulty: entry.level as never }
      : { name: `p${String(index)}`, bot: false },
  );
  let state: WallState = engine.create({}, spec.seed, infos, 0).state;
  const book = seeded(spec.seed * 7919 + 13);
  const fallback = seeded(spec.seed * 104729 + 7);
  const randoms = players.map((_, index) => seeded(spec.seed * 31 + index * 977 + 1));
  const memos = players.map(() => ({}) as Record<string, unknown>);
  const decisions = Array<number>(seats).fill(0);
  const totalMs = Array<number>(seats).fill(0);
  const totalCpu = Array<number>(seats).fill(0);
  const maxCpu = Array<number>(seats).fill(0);
  const maxMs = Array<number>(seats).fill(0);
  const faults = Array<number>(seats).fill(0);
  let steps = 0;
  while (state.phase !== 'finished') {
    steps += 1;
    if (steps > 2000) throw new Error('match did not end');
    const id = actorId(state) as string;
    const seat = roomSeat(id);
    const entry = players[seat] as WallStrategy | { level: string };
    if (state.phase === 'wall' || ('level' in entry && !(spec.opening === 'book' && state.phase === 'setup'))) {
      // the engine's own bot plays this step
      const due = state.dueAt;
      if (due === null) throw new Error('no deadline for an engine seat');
      state = engine.advance(state, due).state;
      continue;
    }
    const { board } = toBoard(state);
    let turn: Turn;
    if (state.phase === 'setup' && spec.opening === 'book') turn = bookPlacement(board, book);
    else {
      const strategy = entry as WallStrategy;
      const legal = legalTurns(board);
      const started = performance.now();
      const cpu = process.cpuUsage();
      let chosen: Turn | null = null;
      try {
        chosen = await strategy.decide(board, {
          seat: board.turn,
          budgetMs: spec.budgetMs,
          random: randoms[seat] as Random,
          memo: memos[seat] as Record<string, unknown>,
        });
      } catch (error) {
        if (process.env.BOTLAB_DEBUG) console.error(error);
      }
      const took = performance.now() - started;
      const used = process.cpuUsage(cpu);
      const usedMs = (used.user + used.system) / 1000;
      totalCpu[seat] = (totalCpu[seat] as number) + usedMs;
      if (usedMs > (maxCpu[seat] as number)) maxCpu[seat] = usedMs;
      decisions[seat] = (decisions[seat] as number) + 1;
      totalMs[seat] = (totalMs[seat] as number) + took;
      if (took > (maxMs[seat] as number)) maxMs[seat] = took;
      const key = chosen ? turnKey(chosen) : '';
      const match = legal.find((option) => turnKey(option) === key) ??
        // a placement may leave the kind out when only one is allowed
        (chosen?.place !== undefined && chosen.kind === undefined
          ? legal.find((option) => option.place === chosen?.place)
          : undefined);
      if (!match) {
        faults[seat] = (faults[seat] as number) + 1;
        turn = legal[Math.floor(fallback() * legal.length)] as Turn;
      } else turn = match;
    }
    state = act(state, id, turn);
  }
  const result = state.result as NonNullable<WallState['result']>;
  const idOf = (index: number): string => `p${String(index)}`;
  const points = players.map((_, index) => result.scores.find((entry) => entry.id === idOf(index))?.points ?? 0);
  const firstBoard = state.standings?.map((entry) => roomSeat(entry.id)) ?? null;
  return {
    id: spec.id,
    game: spec.game,
    players: spec.players,
    seed: spec.seed,
    opening: spec.opening,
    score: players.map((_, index) =>
      !result.winners.includes(idOf(index)) ? 0 : seats === 2 && result.winners.length > 1 ? 0.5 : 1,
    ),
    ...(firstBoard && { marks: { 'first on board 1': players.map((_, index) => (firstBoard[0] === index ? 1 : 0)) } }),
    detail: {
      reports: memos.map((memo) => memo.report ?? null),
      points,
      ranking: result.ranking.map(roomSeat),
      ...(firstBoard && { firstBoard, firstBoardPoints: state.standings?.map((entry) => entry.points) }),
      walls: state.turns,
    },
    decisions,
    meanMs: totalMs.map((total, index) => ((decisions[index] as number) ? total / (decisions[index] as number) : 0)),
    maxMs,
    cpuMs: totalCpu.map((total, index) => ((decisions[index] as number) ? total / (decisions[index] as number) : 0)),
    maxCpuMs: maxCpu,
    faults,
  };
}

// Keep the unused-import check honest for readers: SETUP and MOVE name the phases a strategy is asked in.
void SETUP;
void MOVE;
void isRejection;

const lab: GameLab<Board, Turn> = {
  id: 'wall',
  play,
  async strategy(spec) {
    const made = await player(spec);
    if ('level' in made) throw new Error(`${spec} is the engine's own bot: it plays only in matches`);
    return made;
  },
  model,
  sets: {
    // the expert's three best turns by its own three-turn value: what the product's AI seat is shown today
    top3: ['core:rank?k=1', 'core:rank?k=2', 'core:rank?k=3'],
    // the same for the round-1 champion: its three most searched root moves
    champ3: ['mctsrank?k=1', 'mctsrank?k=2', 'mctsrank?k=3'],
    // first-draft styles on the expert's search (hand-set weights, before any tuning); the first is the default
    styles0: [
      'neutral=tuned?style=expert',
      'defensive=tuned?openBorder=1.2&settled=0.5',
      'aggressive=tuned?openBorder=0.2&rivalBorder=0.3&intrude=1.5',
    ],
    // the tuned entrant's styles (round 1): its tuned weights and a fourth turn of reading, leaning either way
    styles1: ['neutral=tuned?style=neutral', 'defensive=tuned?style=defensive', 'aggressive=tuned?style=aggressive'],
    // three-seat first board: play your own game, or work against one rival (strategies/gang.ts)
    target0: [
      'own=core:expert',
      'leader=gang?target=leader&read=deep&own=0.25',
      'next=gang?target=next&read=deep&own=0.25',
      'prev=gang?target=prev&read=deep&own=0.25',
    ],
  },
  rules: {
    // "ahead: secure; behind: take risks; otherwise balanced" (lead = cells reached first, mine minus the best rival's)
    ahead: 'lead>2:defensive;lead<-2:aggressive;neutral',
    behind: 'lead>2:aggressive;lead<-2:defensive;neutral',
  },
};
export default lab;
