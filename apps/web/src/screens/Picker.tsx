import { ThemeImage } from '../themes/ThemeImage.tsx';
import type { RoomView } from '@archive/contracts';
import { AI_BOTS } from '@archive/contracts';
import {
  BOT_LEVELS,
  BUNDLES,
  DEFAULT_GAME_LEVEL,
  GAME_BY_ID,
  GAME_LEVEL_IDS,
  LEVEL_LABELS,
  gameOrigin,
  gamesOf,
  hasSteps,
} from '@archive/engine/display';
import type { Game } from '@archive/engine/display';
import { useEffect, useRef, useState } from 'react';
import type { Session } from '../net/session.ts';
import { LevelSummary } from './LevelSummary.tsx';
import {
  AI_GROUP_LABEL,
  EXILE_VARIANT,
  PICKER_HEADINGS,
  aiOffered,
  botSeatName,
  gameAvailable,
  nextLevelMemory,
  pickerBots,
  pickerModel,
  pickerStepEntry,
  shownPickerStep,
  startPayload,
} from './screen-logic.ts';
import type { LevelMemory, PickerChoice, PickerStep } from './screen-logic.ts';
import { useScreenEntry } from './useScreenEntry.ts';
import './picker-motion.css';

const NOT_CONNECTED = '연결이 끊겼어요. 연결이 돌아오면 다시 시도해 주세요.';
const LEGEND_COVER = BUNDLES.find(({ id }) => id === 'legend')?.cover;

/**
 * The game picker of a lobby and of practice in three steps (GAMES-2): the bundle first (GAMES-23), then
 * every game of it, then the chosen game with its game and bot levels, its progression, the values the level
 * sets and the start (GAMES-4, GAMES-21).
 */
export function Picker({
  view,
  session,
  onBack,
  onNotice,
  admin = false,
}: {
  admin?: boolean;
  view: RoomView;
  session: Session;
  onBack: () => void;
  onNotice: (message: string | null) => void;
}) {
  const [choice, setChoice] = useState<PickerChoice>({
    bundle: '',
    game: '',
    difficulty: DEFAULT_GAME_LEVEL,
    matchVariant: '',
    bots: [],
  });
  const [step, setStep] = useState<PickerStep>('bundles');
  useScreenEntry(PICKER_HEADINGS.bundles);
  const memory = useRef<LevelMemory | undefined>(undefined);
  const model = pickerModel(view, choice, admin);
  const bots = pickerBots(view, choice, admin, model);
  // A change of level marks the values against the one shown before; a change of game starts without marks.
  const levels = nextLevelMemory(
    memory.current,
    model.game,
    model.variantEnabled ? model.variant : undefined,
    choice.difficulty,
  );
  memory.current = levels;
  // A game the table no longer allows, after someone leaves or joins, returns the host to the list.
  const game = step === 'setup' ? GAME_BY_ID.get(model.game) : undefined;
  const bundle = BUNDLES.find(({ id }) => id === model.bundle);
  const shown = shownPickerStep(step, game !== undefined, bundle !== undefined);

  // Each step opens at its top with its heading focused, going on and going back alike (T293 acceptance);
  // the card chosen before keeps its aria-current mark instead of the focus.
  const moved = useRef(false);
  const before = useRef<PickerStep>(shown);
  useEffect(() => {
    const heading = pickerStepEntry(before.current, shown);
    before.current = shown;
    if (!moved.current || heading === null) return;
    window.scrollTo(0, 0);
    document.getElementById(heading)?.focus({ preventScroll: true });
    // Only a change of step moves the focus, never a change of setting.
  }, [shown]);
  useEffect(() => {
    if (step !== shown) setStep(shown);
  }, [step, shown]);
  const go = (next: PickerStep) => {
    moved.current = true;
    setStep(next);
  };

  if (shown === 'bundles') {
    return (
      <section key="bundles" className="screen catalogue-screen" aria-labelledby="picker-heading">
        <button type="button" className="muted-button" id="close-picker" onClick={onBack}>
          {model.back}
        </button>
        <header className="screen-heading">
          <div>
            <h1 id="picker-heading" tabIndex={-1}>
              {model.heading}
            </h1>
            <p className="subtle intro" id="picker-count">
              {model.intro}
            </p>
          </div>
        </header>
        <div
          id="bundle-catalogue"
          className="game-catalogue illustrated-catalogue"
          role="group"
          aria-label="묶음 선택"
        >
          {BUNDLES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="frame game-choice bundle-choice"
              data-bundle={entry.id}
              aria-label={entry.title}
              aria-describedby={`bundle-intro-${entry.id}`}
              aria-current={choice.bundle === entry.id || undefined}
              onClick={() => {
                setChoice({ ...choice, bundle: entry.id });
                go('games');
              }}
            >
              <ThemeImage className="choice-cover" alt="" src={entry.cover} />
              <span className="choice-caption">
                <strong className="display-text">{entry.title}</strong>
                <small id={`bundle-intro-${entry.id}`}>{entry.intro}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
    );
  }

  if (!game) {
    const listed = bundle ? gamesOf(bundle.id) : [];
    return (
      <section key="games" className="screen catalogue-screen" aria-labelledby="games-heading">
        <button
          type="button"
          className="muted-button"
          id="games-back"
          onClick={() => {
            go('bundles');
          }}
        >
          ← 묶음 고르기
        </button>
        <header className="screen-heading">
          <div>
            <h1 id="games-heading" tabIndex={-1}>
              {bundle?.title ?? model.heading}
            </h1>
            <p className="subtle intro" id="games-intro">
              {bundle?.intro}
            </p>
          </div>
        </header>
        <div
          id="game-catalogue"
          className={
            bundle?.id === 'legend' ? 'game-catalogue illustrated-catalogue' : 'game-catalogue'
          }
          role="group"
          aria-label="게임 선택"
        >
          {listed.map((entry) => (
            <GameChoice
              key={entry.id}
              game={entry}
              available={gameAvailable(entry, model.participants)}
              count={model.count}
              chosen={choice.game === entry.id}
              onChoose={() => {
                setChoice({ ...choice, game: entry.id });
                go('setup');
              }}
            />
          ))}
        </div>
        {listed.length === 0 && <p className="subtle">아직 이 묶음에 올라온 게임이 없어요.</p>}
      </section>
    );
  }

  return (
    <section key="setup" className="screen catalogue-screen" aria-labelledby="setup-heading">
      <button
        type="button"
        className="muted-button"
        id="picker-back"
        onClick={() => {
          go('games');
        }}
      >
        ← 게임 목록
      </button>
      <form
        className="frame panel form-panel form picker-setup"
        onSubmit={(event) => {
          event.preventDefault();
          onNotice(
            session.send({ type: 'room.start', ...startPayload(model, choice, admin, view) })
              ? null
              : NOT_CONNECTED,
          );
        }}
      >
        <div className="picker-game">
          <GameCover game={game} className="game-art" />
          <div>
            <p className="picker-kicker">{model.heading}</p>
            <h1 id="setup-heading" className="display-text" tabIndex={-1}>
              {game.name}
            </h1>
            <p className="game-origin">{gameOrigin(game)}</p>
            <p className="subtle">{game.description}</p>
            <p id="match-format" className="subtle">
              {model.format}
            </p>
          </div>
        </div>
        <div className="settings-grid">
          <label id="match-difficulty-setting">
            게임 난이도
            {hasSteps(model.game) ? (
              <select
                name="difficulty"
                value={choice.difficulty}
                onChange={(event) => {
                  setChoice({ ...choice, difficulty: event.target.value });
                }}
              >
                {GAME_LEVEL_IDS.map((id) => (
                  <option key={id} value={id}>
                    {LEVEL_LABELS[id]}
                  </option>
                ))}
              </select>
            ) : (
              // A game without steps keeps the control's box, so the layout does not jump between games (DESIGN-7).
              <select id="no-game-steps" disabled value="">
                <option value="">-</option>
              </select>
            )}
          </label>
          {model.showBotLevel && (
            <fieldset
              id="practice-bot-difficulty-setting"
              className={
                model.botSeats > 1 || model.observeOffered ? 'bot-menus many' : 'bot-menus'
              }
            >
              {model.botSeats > 1 && <legend>봇 난이도</legend>}
              {model.observeOffered && (
                <label className="bot-setting observe-switch" htmlFor="practice-observe">
                  <input
                    type="checkbox"
                    id="practice-observe"
                    name="observe"
                    checked={model.observe}
                    onChange={(event) => {
                      setChoice({ ...choice, observe: event.target.checked });
                    }}
                  />
                  관전
                </label>
              )}
              {bots.map((value, index) => {
                const id =
                  model.botSeats === 1
                    ? 'practice-bot-difficulty'
                    : `practice-bot-difficulty-${String(index + 1)}`;
                return (
                  <label key={id} htmlFor={id}>
                    {model.botSeats === 1 ? '봇 난이도' : botSeatName(index)}
                    <select
                      name={`bot${String(index + 1)}`}
                      id={id}
                      value={value}
                      onChange={(event) => {
                        const next: string[] = bots.slice();
                        next[index] = event.target.value;
                        setChoice({ ...choice, bots: next });
                      }}
                    >
                      {BOT_LEVELS.map(({ id: level, label }) => (
                        <option key={level} value={level}>
                          {label}
                        </option>
                      ))}
                      {aiOffered(admin, model.game) && (
                        <optgroup label={AI_GROUP_LABEL}>
                          {AI_BOTS.map(({ id: ai, label }) => (
                            <option key={ai} value={ai}>
                              {label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                );
              })}
            </fieldset>
          )}
          {model.variantEnabled && (
            <label id="match-variant-setting">
              진행 방식
              <select
                name="matchVariant"
                value={model.variant}
                onChange={(event) => {
                  setChoice({ ...choice, matchVariant: event.target.value });
                }}
              >
                <option value="">1화 · 메인 매치</option>
                <option value={EXILE_VARIANT} disabled={!model.exileEnabled}>
                  12화 · 유배지 매치 (2~3명)
                </option>
              </select>
            </label>
          )}
        </div>
        <LevelSummary
          gameId={model.game}
          level={choice.difficulty}
          {...(model.variantEnabled && { variant: model.variant })}
          {...(levels.previous !== undefined && { previous: levels.previous })}
        />
        <button className="frame primary" type="submit">
          선택한 게임 시작
        </button>
      </form>
    </section>
  );
}

function GameChoice({
  game,
  available,
  count,
  chosen,
  onChoose,
}: {
  game: Game;
  available: boolean;
  count: number;
  chosen: boolean;
  onChoose: () => void;
}) {
  const seats = `seats-${game.id}`;
  const origin = `origin-${game.id}`;
  const description = `description-${game.id}`;
  const induction = game.inducted ? `induction-${game.id}` : undefined;
  const inductee = game.bundle === 'legend';
  const className = `frame game-choice${inductee ? ' inductee-choice' : ''}${available ? '' : ' unavailable'}`;
  return (
    <button
      type="button"
      className={className}
      data-game={game.id}
      aria-label={game.name}
      aria-describedby={[origin, induction, description, seats].filter(Boolean).join(' ')}
      aria-current={chosen || undefined}
      disabled={!available}
      onClick={onChoose}
    >
      <GameCover game={game} className={inductee ? 'choice-cover' : 'game-art'} lazy />
      <span className={inductee ? 'choice-caption' : undefined}>
        <strong className="display-text">{game.name}</strong>
        <small className="game-origin" id={origin}>
          {gameOrigin(game)}
        </small>
        {induction && <small id={induction}>{game.inducted}</small>}
        <small id={description}>{game.description}</small>
        <small id={seats}>
          {game.minSeats === game.seats
            ? `${String(game.seats)}명`
            : `${String(game.minSeats)}~${String(game.seats)}명`}
          {!available &&
            (count < game.minSeats
              ? ` · ${String(game.minSeats - count)}명 더 필요`
              : ` · ${String(count - game.seats)}명 초과`)}
        </small>
      </span>
    </button>
  );
}

function GameCover({ game, className, lazy }: { game: Game; className: string; lazy?: boolean }) {
  const engineCover = game.engine ? GAME_BY_ID.get(game.engine)?.cover : undefined;
  const fallback = game.bundle === 'legend' ? LEGEND_COVER : undefined;
  return (
    <ThemeImage
      className={className}
      alt=""
      loading={lazy ? 'lazy' : undefined}
      src={engineCover ?? game.cover}
      onError={
        fallback
          ? ({ currentTarget }) => {
              if (currentTarget.getAttribute('src') !== fallback) currentTarget.src = fallback;
            }
          : undefined
      }
    />
  );
}
