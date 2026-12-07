import type { RoomView } from '@archive/contracts';
import { BOT_LEVELS, CATEGORIES, GAMES, gameOrigin } from '@archive/engine';
import type { Game } from '@archive/engine';
import { useRef, useState } from 'react';
import type { Session } from '../net/session.ts';
import { LevelSummary } from './LevelSummary.tsx';
import {
  CATALOGUE_ALL,
  EXILE_VARIANT,
  gameAvailable,
  nextLevelMemory,
  pickerModel,
  startPayload,
} from './screen-logic.ts';
import type { LevelMemory, PickerChoice } from './screen-logic.ts';
import { useScreenEntry } from './useScreenEntry.ts';

const NOT_CONNECTED = '연결이 끊겼어요. 연결이 돌아오면 다시 시도해 주세요.';

/** The game picker of a lobby and of practice: the catalogue, the game and bot levels with their values, and the start (GAMES-2, GAMES-4, GAMES-21). */
export function Picker({
  view,
  session,
  onBack,
  onNotice,
}: {
  view: RoomView;
  session: Session;
  onBack: () => void;
  onNotice: (message: string | null) => void;
}) {
  const [choice, setChoice] = useState<PickerChoice>({
    game: '',
    difficulty: 'normal',
    botDifficulty: view.settings.botDifficulty ?? 'normal',
    matchVariant: '',
  });
  const [category, setCategory] = useState('');
  useScreenEntry('picker-heading');
  const memory = useRef<LevelMemory | undefined>(undefined);
  const model = pickerModel(view, choice);
  // A change of level marks the values against the one shown before; a change of game starts without marks.
  const levels = nextLevelMemory(
    memory.current,
    model.game,
    model.variantEnabled ? model.variant : undefined,
    choice.difficulty,
  );
  memory.current = levels;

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
      <form
        className="frame panel form-panel form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!model.game) {
            onNotice('게임을 하나 골라 주세요.');
            return;
          }
          onNotice(
            session.send({ type: 'room.start', ...startPayload(model, choice) })
              ? null
              : NOT_CONNECTED,
          );
        }}
      >
        <fieldset>
          <legend>게임 선택</legend>
          <div
            id="catalogue-filters"
            className="catalogue-filters"
            role="group"
            aria-label="게임 종류"
          >
            {['', ...CATEGORIES].map((name) => (
              <button
                key={name}
                type="button"
                className="frame secondary"
                data-category={name}
                aria-pressed={category === name}
                onClick={() => {
                  setCategory(name);
                }}
              >
                {name || CATALOGUE_ALL}
              </button>
            ))}
          </div>
          <div id="game-catalogue" className="game-catalogue">
            {GAMES.map((game) => (
              <GameChoice
                key={game.id}
                game={game}
                hidden={category !== '' && game.category !== category}
                available={gameAvailable(game, model.participants)}
                checked={model.game === game.id}
                onChoose={() => {
                  setChoice({ ...choice, game: game.id });
                }}
              />
            ))}
          </div>
        </fieldset>
        <div className="picker-bar">
          <p
            id="picker-choice"
            className={model.game ? 'picker-choice is-chosen' : 'picker-choice'}
            role="status"
          >
            {model.choiceName}
          </p>
          <div className="settings-grid">
            <label id="match-difficulty-setting">
              게임 난이도
              <select
                name="difficulty"
                value={choice.difficulty}
                onChange={(event) => {
                  setChoice({ ...choice, difficulty: event.target.value });
                }}
              >
                <option value="easy">쉬움</option>
                <option value="normal">보통</option>
                <option value="hard">어려움</option>
              </select>
            </label>
            <label id="practice-bot-difficulty-setting" hidden={!model.showBotLevel}>
              봇 난이도
              <select
                name="botDifficulty"
                id="practice-bot-difficulty"
                disabled={!model.showBotLevel}
                value={choice.botDifficulty}
                onChange={(event) => {
                  setChoice({ ...choice, botDifficulty: event.target.value });
                }}
              >
                {BOT_LEVELS.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label id="match-variant-setting">
              네모 세기 진행 방식
              <select
                name="matchVariant"
                disabled={!model.variantEnabled}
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
          </div>
          <LevelSummary
            gameId={model.game}
            level={choice.difficulty}
            {...(model.variantEnabled && { variant: model.variant })}
            {...(levels.previous !== undefined && { previous: levels.previous })}
          />
          <p id="match-format" className="subtle">
            {model.format}
          </p>
          <button className="frame primary" type="submit">
            선택한 게임 시작
          </button>
        </div>
      </form>
    </section>
  );
}

function GameChoice({
  game,
  hidden,
  available,
  checked,
  onChoose,
}: {
  game: Game;
  hidden: boolean;
  available: boolean;
  checked: boolean;
  onChoose: () => void;
}) {
  const origin = `origin-${game.id}`;
  const description = `description-${game.id}`;
  return (
    <label
      className={available ? 'frame game-choice' : 'frame game-choice unavailable'}
      hidden={hidden}
    >
      <img className="game-art" alt="" loading="lazy" src={game.cover} />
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
      <input
        type="radio"
        name="game"
        value={game.id}
        aria-label={game.name}
        aria-describedby={`${origin} ${description}`}
        disabled={!available}
        checked={checked}
        onChange={onChoose}
      />
    </label>
  );
}
