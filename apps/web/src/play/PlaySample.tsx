import { useMemo } from 'react';
import { TopBar } from '../screens/TopBar.tsx';
import { PlayShell } from './PlayShell.tsx';
import { clockModel, standings, statusModel } from './play-model.ts';
import { sampleView } from './sample.ts';
import { createWarningStore } from './warnings.ts';

// The shell on a sample view (`?play-sample`, development only): the countdown first in the status strip, the
// private warning, and the game information in the sheet, to be set beside the legacy shell at each size.

export function PlaySample() {
  const view = useMemo(sampleView, []);
  const warnings = useMemo(() => {
    const store = createWarningStore();
    store.getState().show('지금은 낼 수 없는 카드예요. 다른 카드를 골라 주세요.');
    return store;
  }, []);
  return (
    <>
      <TopBar name="나" onPlayerMenu={null} />
      <main className="shell">
        <PlayShell
          status={statusModel(view)}
          clock={clockModel(view)}
          epoch={view}
          standings={standings(view)}
          roomScore="10점"
          warnings={warnings}
          connectionLost={false}
          onLeave={() => undefined}
          table={
            <div
              className="frame panel"
              style={{ height: '100cqh', display: 'grid', placeItems: 'center' }}
            >
              <p className="subtle">표 위의 판</p>
            </div>
          }
        />
      </main>
    </>
  );
}
