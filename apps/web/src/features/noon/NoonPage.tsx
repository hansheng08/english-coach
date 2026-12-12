import type { AppError, CheckinEvent, ReviewRating, SrsSettings } from '@english-coach/contracts';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api';
import type { ApiClient } from '../../api';
import { AccountMenu } from '../../ui/AccountMenu';
import { NoonListStatus, SimplifiedNote, useNoonList } from '../../ui/noon-list';
import type { NoonList } from '../../ui/noon-list';
import { ChoiceQuestion } from './ChoiceQuestion';
import styles from './Noon.module.css';
import { OrderQuestion } from './OrderQuestion';
import { NO_MIC_TEXT } from './parts';
import type { RateProps } from './parts';
import { RecallQuestion } from './RecallQuestion';
import { errorText } from './errors';
import { buildNoonSession, noonComposition } from './session';
import type { NoonCardView, NoonComposition } from './session';

const FULL_DAY = 25;
const DESKTOP_QUERY = '(min-width: 900px)';

type Loaded = {
  readonly list: NoonList;
  readonly views: readonly NoonCardView[];
  readonly srs: SrsSettings;
  readonly composition: NoonComposition;
};

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly text: string }
  | { readonly kind: 'ready'; readonly data: Loaded };

const failed = (e: AppError): LoadState => ({ kind: 'error', text: errorText(e) });

/** 名單已凍結：只讀卡、今天已評過的卡與間隔設定（不再碰計畫或名單端點）。 */
async function load(client: ApiClient, list: NoonList): Promise<LoadState> {
  const { listCards, listReviewedCardIds, getSrsSettings } = client;
  if (listCards === undefined || listReviewedCardIds === undefined || getSrsSettings === undefined) {
    return failed({ kind: 'internal', message: 'noon api methods are not available' });
  }
  const [cards, reviewed, srs] = await Promise.all([listCards(list.cardIds), listReviewedCardIds(list.planDate), getSrsSettings()]);
  if (!cards.ok) return failed(cards.error);
  if (!reviewed.ok) return failed(reviewed.error);
  if (!srs.ok) return failed(srs.error);
  return {
    kind: 'ready',
    data: {
      list,
      views: buildNoonSession(list, cards.value, reviewed.value),
      srs: srs.value,
      composition: noonComposition(cards.value),
    },
  };
}

function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(DESKTOP_QUERY);
    const sync = () => {
      setDesktop(query.matches);
    };
    sync();
    query.addEventListener('change', sync);
    return () => {
      query.removeEventListener('change', sync);
    };
  }, []);
  return desktop;
}

function Shell({ title, children, rail }: { readonly title: string; readonly children: ReactNode; readonly rail?: ReactNode }) {
  return (
    <div className={styles['page']}>
      <header className={styles['top']}>
        <Link to="/" className={styles['back']}>
          <span aria-hidden="true">← </span>
          回今天
        </Link>
        <AccountMenu />
      </header>
      <h1 className={styles['title']}>{title}</h1>
      <div className={styles['cols']}>
        <main className={styles['main']}>{children}</main>
        {rail === undefined ? null : <aside className={styles['rail']}>{rail}</aside>}
      </div>
    </div>
  );
}

function ErrorCard({
  title,
  text,
  action,
  onRetry,
}: {
  readonly title: string;
  readonly text: string;
  readonly action: string;
  readonly onRetry: () => void;
}) {
  return (
    <section className={styles['errCard']} role="alert">
      <h2 className={styles['errTitle']}>{title}</h2>
      <p>{text}</p>
      <button type="button" className={styles['secondary']} onClick={onRetry}>
        {action}
      </button>
    </section>
  );
}

function Composition({ composition, seedRemaining }: { readonly composition: NoonComposition; readonly seedRemaining: number | null }) {
  return (
    <ul className={styles['compose']}>
      <li>到期舊卡 {composition.dueOld}</li>
      <li>新卡 {composition.newCards}</li>
      {seedRemaining === null ? null : <li>種子庫剩餘 {seedRemaining} 條</li>}
    </ul>
  );
}

export function NoonPage() {
  const { state, retry } = useNoonList();

  switch (state.kind) {
    case 'checking':
      return (
        <Shell title="中午｜複習">
          <p className={styles['hint']}>載入今天的字卡…</p>
        </Shell>
      );
    case 'error':
      // 計畫請求本身出錯（名單狀態還不知道）：「重試」只重新進入流程，不送 retry: true。
      return (
        <Shell title="中午｜複習">
          <ErrorCard title="今天的字卡沒有載入" text={errorText(state.error)} action="重試" onRetry={retry} />
        </Shell>
      );
    case 'waiting':
    case 'retrying':
    case 'failed':
      return (
        <Shell title="中午｜複習">
          <NoonListStatus state={state} onRetry={retry} />
        </Shell>
      );
    case 'frozen':
      return <NoonFrozen list={state.list} />;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

function NoonFrozen({ list }: { readonly list: NoonList }) {
  const { client } = useApi();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    void load(client, list).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [client, list, attempt]);

  // 名單已凍結：只重讀卡，不送 retry: true，也不放「重試」。
  const reload = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  switch (state.kind) {
    case 'loading':
      return (
        <Shell title="中午｜複習">
          <p className={styles['hint']}>載入今天的字卡…</p>
        </Shell>
      );
    case 'error':
      return (
        <Shell title="中午｜複習">
          <ErrorCard title="今天的字卡沒有載入" text={state.text} action="重新載入" onRetry={reload} />
        </Shell>
      );
    case 'ready':
      return <NoonSession data={state.data} />;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

function Question({ view, rate }: { readonly view: NoonCardView; readonly rate: RateProps }) {
  switch (view.mode) {
    case 'B':
      return <OrderQuestion view={view} rate={rate} />;
    case 'A_choice':
      return <ChoiceQuestion view={view} rate={rate} />;
    case 'A_recall':
      return <RecallQuestion view={view} rate={rate} />;
    default: {
      const unreachable: never = view.mode;
      return unreachable;
    }
  }
}

function NoonSession({ data }: { readonly data: Loaded }) {
  const { client } = useApi();
  const { list, views, srs, composition } = data;
  const total = list.cardIds.length;
  const [pos, setPos] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkinError, setCheckinError] = useState<string | null>(null);
  const desktop = useIsDesktop();

  const sendCheckin = useCallback(
    async (status: CheckinEvent['status'], step: string) => {
      if (client.checkin === undefined) {
        setCheckinError(errorText({ kind: 'internal', message: 'checkin is not available' }));
        return;
      }
      const result = await client.checkin({ planDate: list.planDate, slot: 'noon', step, status });
      if (!result.ok) setCheckinError(errorText(result.error));
    },
    [client, list.planDate],
  );

  // 打開頁面＝進入中午；0 張（或張數都已評完）時同時算完成（ARCHITECTURE §4.15.4）。打卡失敗不擋作答。
  useEffect(() => {
    void (async () => {
      await sendCheckin('opened', 'slot');
      if (views.length === 0) await sendCheckin('completed', 'cards');
    })();
  }, [sendCheckin, views.length]);

  const view = views[pos];
  const done = total - (views.length - pos);

  const rate = useCallback(
    async (rating: ReviewRating) => {
      if (view === undefined || busy) return;
      if (client.review === undefined) {
        setError(errorText({ kind: 'internal', message: 'review is not available' }));
        return;
      }
      setBusy(true);
      const result = await client.review({ cardId: view.card.id, mode: view.mode === 'B' ? 'B' : 'A', rating });
      setBusy(false);
      // 409：今天已評過，不顯示錯誤、算這張答完（#91）。
      if (result.ok || result.error.kind === 'conflict') {
        setError(null);
        setPos(pos + 1);
        if (pos + 1 >= views.length) void sendCheckin('completed', 'cards');
        return;
      }
      setError(errorText(result.error));
    },
    [busy, client, pos, sendCheckin, view, views.length],
  );

  const seedRemaining = list.seedRemaining;
  const rail = desktop ? (
    <>
      <section className={styles['railBlock']}>
        <h2 className={styles['railTitle']}>今日進度</h2>
        <p className={styles['railNumber']}>
          {Math.min(done, total)}／{total}
        </p>
        <Composition composition={composition} seedRemaining={seedRemaining} />
      </section>
      <p className={styles['railNote']}>{NO_MIC_TEXT}</p>
      <Link to="/cards/new" className={styles['secondaryLink']}>
        新增字卡
      </Link>
    </>
  ) : undefined;

  const shown = Math.min(done + 1, total);
  const title = total === 0 ? '中午｜複習 0／0' : view === undefined ? `中午｜複習 ${String(total)}／${String(total)}` : `中午｜複習 ${String(shown)}／${String(total)}`;

  const notice =
    total < FULL_DAY && (total === 0 || done === 0) ? (
      <section className={styles['notice']}>
        <h2 className={styles['noticeTitle']}>今天只有 {total} 張</h2>
        <p>
          {total === 0
            ? '沒有到期的舊卡，新卡和種子庫也都用完了，今天中午沒有要複習的卡。'
            : `今天排了 ${String(total)} 張，少於 ${String(FULL_DAY)} 張，組成如下。`}
        </p>
        <Composition composition={composition} seedRemaining={seedRemaining} />
      </section>
    ) : null;

  const note = <SimplifiedNote reason={list.noonFallbackReason} />;
  const checkinLine = checkinError === null ? null : <p className={styles['checkinError']}>打卡沒有送出：{checkinError}</p>;

  if (view === undefined) {
    return (
      <Shell title={title} {...(rail === undefined ? {} : { rail })}>
        {note}
        {notice}
        <section className={styles['doneCard']} role="status">
          <h2 className={styles['doneTitle']}>
            <span aria-hidden="true">✓ </span>
            {total === 0 ? '中午這段算完成了' : '今天的複習都答完了'}
          </h2>
          <p>{total === 0 ? '打開這一頁就算進入並完成中午（沒有要答的卡）。' : `${String(total)} 張都評過了，中午完成。`}</p>
          <Link to="/" className={styles['secondaryLink']}>
            回今天
          </Link>
        </section>
        {checkinLine}
      </Shell>
    );
  }

  const rateProps = {
    today: list.planDate,
    srs,
    busy,
    error,
    onRate: (rating: ReviewRating) => {
      void rate(rating);
    },
  };
  return (
    <Shell title={title} {...(rail === undefined ? {} : { rail })}>
      <div
        className={styles['meter']}
        role="progressbar"
        aria-label="今天的複習進度"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <span className={styles['meterFill']} style={{ transform: `scaleX(${String(total === 0 ? 0 : done / total)})` }} />
      </div>
      {note}
      {notice}
      <Question key={view.card.id} view={view} rate={rateProps} />
      {checkinLine}
    </Shell>
  );
}
