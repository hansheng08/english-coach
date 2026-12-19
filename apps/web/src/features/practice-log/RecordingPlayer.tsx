import { useCallback, useEffect, useMemo, useState } from 'react';
import { err, ok, toApiErrorBody } from '@english-coach/contracts';
import type { StoragePath } from '@english-coach/contracts';
import { useApi } from '../../api';
import { createAudioPlayer } from '../../audio/player';
import type { PlayerState } from '../../audio/player';
import { PlayIcon, StopIcon } from '../../ui/icons';
import styles from './PracticeLog.module.css';

const IDLE: PlayerState = { kind: 'idle' };

/**
 * 錄音播放（單次頁）：按下播放才跟 `audioSignedUrl` 要網址（3600 秒），只用網址串流播放，不下載、不快取。
 * 取不到網址時只有這一區顯示原因與「重試」，逐字稿與診斷照常。
 */
export function RecordingPlayer({ path, expires }: { readonly path: StoragePath; readonly expires?: string }) {
  const { client } = useApi();
  const player = useMemo(
    () =>
      createAudioPlayer({
        resolve: async (source) => {
          if (source.kind !== 'path') return err({ kind: 'internal', message: 'unsupported source', retryable: false });
          const r = await client.audioSignedUrl(source.path);
          return r.ok ? ok({ url: r.value, durationMs: null }) : err(toApiErrorBody(r.error).error);
        },
        createAudio: () => new Audio(),
      }),
    [client],
  );
  const [state, setState] = useState<PlayerState>(IDLE);
  useEffect(() => {
    const unsubscribe = player.subscribe(setState);
    return () => {
      unsubscribe();
      player.stop();
    };
  }, [player]);
  const play = useCallback(() => {
    void player.play({ kind: 'path', path });
  }, [player, path]);
  const stop = useCallback(() => {
    player.stop();
  }, [player]);

  const busy = state.kind === 'loading';
  const playing = state.kind === 'playing';
  return (
    <div className={styles['player']}>
      <div className={styles['playerRow']}>
        <button
          type="button"
          className={styles['playButton']}
          aria-label={playing ? '停止播放' : '播放錄音'}
          aria-busy={busy}
          disabled={busy}
          onClick={playing ? stop : play}
        >
          {playing ? <StopIcon /> : <PlayIcon />}
        </button>
        <p className={styles['playerNote']}>
          {expires === undefined ? '錄音保存 90 天，之後只剩文字。' : `錄音保存到 ${expires}（90 天），之後只剩文字。`}
        </p>
      </div>
      {state.kind === 'error' ? (
        <div className={styles['playerError']} role="alert">
          <p className={styles['playerErrorText']}>
            {state.error.kind === 'storage_failed' ? '錄音暫時取不到，請再試一次。' : '錄音沒辦法播放，請再試一次。'}
          </p>
          <button type="button" className={styles['retry']} onClick={play}>
            重試
          </button>
        </div>
      ) : null}
    </div>
  );
}
