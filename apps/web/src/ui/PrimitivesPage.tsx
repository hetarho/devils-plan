import { useState } from 'react';
import { Sheet } from './Sheet.tsx';
import { banner, burst, flash, FX, fxSprite, rain, setSound, soundOn } from './effects.ts';
import { drop } from './motion.ts';

// The dev page that shows the design system beside its legacy look: headings, buttons, fields, frames,
// textures, the sheet and the effects (T163). It is reached with `?primitives` and is not in the build.

function Sprite({ frame }: { frame: number }) {
  return (
    <span
      ref={(node) => {
        if (node && !node.firstChild) node.append(fxSprite(frame));
      }}
    />
  );
}

export function PrimitivesPage() {
  const [sheet, setSheet] = useState(false);
  const [sound, setSoundState] = useState(soundOn());
  return (
    <>
      <header className="topbar">
        <div className="shell topbar-inner">
          <a href="/" className="wordmark display-text" aria-label="두뇌게임 홈">
            <span className="brand-icon" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            두뇌게임
          </a>
          <div className="topbar-actions">
            <button
              type="button"
              className="frame secondary sound-toggle"
              aria-pressed={sound}
              onClick={() => {
                setSound(!sound);
                setSoundState(!sound);
              }}
            >
              {sound ? '소리 켜짐' : '소리 꺼짐'}
            </button>
          </div>
        </div>
      </header>
      <main className="shell" data-testid="primitives">
        <section className="screen" aria-labelledby="prim-heading">
          <header className="screen-heading">
            <div>
              <h1 id="prim-heading" tabIndex={-1}>
                디자인 시스템
              </h1>
              <p className="subtle intro">제목, 단추, 틀, 질감, 시트와 효과를 한곳에서 봅니다.</p>
            </div>
          </header>
          <div className="frame panel form-panel form" data-testid="frame-panel">
            <h2>틀과 질감</h2>
            <p className="subtle">숯빛 천 위의 놋쇠 틀입니다.</p>
            <label htmlFor="prim-field">아이디</label>
            <input id="prim-field" placeholder="아이디 입력" maxLength={16} />
            <div className="flex flex-wrap gap-3">
              <button className="frame primary" type="button">
                으뜸 단추
              </button>
              <button className="frame secondary" type="button">
                보조 단추
              </button>
              <button className="muted-button" type="button">
                ← 조용한 단추
              </button>
              <button className="frame primary" type="button" disabled>
                꺼진 단추
              </button>
            </div>
          </div>
          <h2 className="rooms-subheading">효과</h2>
          <div className="frame panel form-panel form">
            <div className="flex flex-wrap items-center gap-3">
              <Sprite frame={FX.crown} />
              <Sprite frame={FX.coin} />
              <Sprite frame={FX.key} />
              <Sprite frame={FX.trophy} />
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                className="frame secondary"
                type="button"
                onClick={(event) => {
                  burst(event.currentTarget, 'sparkle');
                }}
              >
                반짝임
              </button>
              <button
                className="frame secondary"
                type="button"
                onClick={(event) => {
                  burst(event.currentTarget, 'confetti');
                }}
              >
                색종이
              </button>
              <button
                className="frame secondary"
                type="button"
                onClick={() => {
                  rain();
                }}
              >
                리본 비
              </button>
              <button
                className="frame secondary"
                type="button"
                onClick={() => {
                  flash('gold');
                }}
              >
                번쩍임
              </button>
              <button
                className="frame secondary"
                type="button"
                onClick={() => {
                  banner({
                    title: '라운드 승리',
                    detail: '효과 전광판',
                    icon: FX.crown,
                    effect: 'crown',
                    sound: 'win',
                  });
                }}
              >
                전광판
              </button>
              <button
                className="frame secondary"
                type="button"
                data-testid="drop"
                onClick={(event) => {
                  drop(event.currentTarget);
                }}
              >
                떨어뜨리기
              </button>
            </div>
          </div>
          <div className="flex gap-3">
            <button
              className="frame primary"
              type="button"
              data-testid="open-sheet"
              onClick={() => {
                setSheet(true);
              }}
            >
              시트 열기
            </button>
          </div>
        </section>
      </main>
      <Sheet open={sheet} onOpenChange={setSheet} title="규칙">
        <p className="subtle">시트는 아래에서 올라오고 넓은 화면에서는 판 위에 뜹니다.</p>
        {Array.from({ length: 24 }, (_, index) => (
          <p key={index} className="subtle">
            규칙 {index + 1}. 열려 있는 동안 시트만 스크롤됩니다.
          </p>
        ))}
        <button className="frame secondary" type="button">
          시트 안의 단추
        </button>
      </Sheet>
    </>
  );
}
