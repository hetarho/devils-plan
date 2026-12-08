import { ThemeImage } from '../themes/ThemeImage.tsx';
import type { RoomView } from '@archive/contracts';
import { AI_BOTS } from '@archive/contracts';
import {
  BOT_LEVELS,
  DEFAULT_GAME_LEVEL,
  GAME_BY_ID,
  GAME_LEVEL_IDS,
  GAMES,
  LEVEL_LABELS,
  gameOrigin,
  hasSteps,
} from '@archive/engine';
import type { Game } from '@archive/engine';
import { useEffect, useRef, useState } from 'react';
import type { Session } from '../net/session.ts';
import { LevelSummary } from './LevelSummary.tsx';
import {
  AI_GROUP_LABEL,
  EXILE_VARIANT,
  aiOffered,
  botSeatName,
  gameAvailable,
  nextLevelMemory,
  pickerBots,
  pickerModel,
  startPayload,
} from './screen-logic.ts';
import type { LevelMemory, PickerChoice } from './screen-logic.ts';
import { useScreenEntry } from './useScreenEntry.ts';

const NOT_CONNECTED = '연결이 끊겼어요. 연결이 돌아오면 다시 시도해 주세요.';

/**
 * The game picker of a lobby and of practice in two steps (GAMES-2): every game first, then the chosen game
 * with its game and bot levels, its progression, the values the level sets and the start (GAMES-4, GAMES-21).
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
    game: '',
    difficulty: DEFAULT_GAME_LEVEL,
    matchVariant: '',
    bots: [],
  });
  const [step, setStep] = useState<'games' | 'setup'>('games');
  useScreenEntry('picker-heading');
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

  // Each step opens at its top with its heading focused; going back focuses the game chosen before.
  const moved = useRef(false);
  const setup = game !== undefined;
  useEffect(() => {
    if (!moved.current) return;
    if (setup) {
      window.scrollTo(0, 0);
      document.getElementById('setup-heading')?.focus({ preventScroll: true });
      return;
    }
    const card = document.querySelector<HTMLElement>(`.game-choice[data-game="${choice.game}"]`);
    if (card) {
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: 'center' });
    } else document.getElementById('picker-heading')?.focus();
    // Only a change of step moves the focus, never a change of setting.
  }, [setup]);
  useEffect(() => {
    if (step === 'setup' && !setup) setStep('games');
  }, [step, setup]);
  const go = (next: 'games' | 'setup') => {
    moved.current = true;
    setStep(next);
  };

  if (!game) {
    return (
      <section className="screen catalogue-screen" aria-labelledby="picker-heading">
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
        <div id="game-catalogue" className="game-catalogue" role="group" aria-label="게임 선택">
          {GAMES.map((entry) => (
            <GameChoice
              key={entry.id}
              game={entry}
              available={gameAvailable(entry, model.participants)}
              chosen={choice.game === entry.id}
              onChoose={() => {
                setChoice({ ...choice, game: entry.id });
                go('setup');
              }}
            />
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="screen catalogue-screen" aria-labelledby="setup-heading">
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
          <ThemeImage className="game-art" alt="" src={game.cover} />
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
  chosen,
  onChoose,
}: {
  game: Game;
  available: boolean;
  chosen: boolean;
  onChoose: () => void;
}) {
  const origin = `origin-${game.id}`;
  const description = `description-${game.id}`;
  return (
    <button
      type="button"
      className={available ? 'frame game-choice' : 'frame game-choice unavailable'}
      data-game={game.id}
      aria-label={game.name}
      aria-describedby={`${origin} ${description}`}
      aria-current={chosen || undefined}
      disabled={!available}
      onClick={onChoose}
    >
      <ThemeImage className="game-art" alt="" loading="lazy" src={game.cover} />
      <span>
        <strong className="display-text">{game.name}</strong>
        <small className="game-origin" id={origin}>
          {gameOrigin(game)}
        </small>
        <small id={description}>{game.description}</small>
        <small>
          {game.minSeats === game.seats
            ? `${String(game.seats)}명`
            : `${String(game.minSeats)}~${String(game.seats)}명`}
        </small>
      </span>
    </button>
  );
}
