import { httpStatusOf, toApiErrorBody, type AppError, type HealthResponse, type Result } from '@english-coach/contracts';
import { formatAdr010EnvLine, type KeyPresence } from '../_shared/config/env.ts';
import { requireUser, type AuthContext, type RequireUserDeps } from '../_shared/db/auth.ts';
import type { EveningStore } from '../_shared/db/evening-store.ts';
import type { PlanStore } from '../_shared/db/plan-store.ts';
import type { ResumeStore } from '../_shared/db/resume-store.ts';
import type { ReviewDb } from '../_shared/db/reviews.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { ShadowStore } from '../_shared/db/shadow-store.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import type { UserDb } from '../_shared/db/user-db.ts';
import type { FetchLike } from '../_shared/news/http.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { z } from 'zod';
import type { CardDb } from '../_shared/db/cards.ts';
import { postCardEnrich, postCards, postCardsLookup } from './cards.ts';
import { postCardsGenerate } from './cards-generate.ts';
import { postCheckins } from './checkins.ts';
import { postEveningAnswer } from './evening/answers.ts';
import { postEveningChunks } from './evening/chunks.ts';
import { postEveningDiagnose } from './evening/diagnose.ts';
import { postEveningUpgrade } from './evening/upgrade.ts';
import { postNoonToday } from './noon.ts';
import { postPlanToday } from './plan.ts';
import { deleteResume, postResume } from './resume.ts';
import { postRetry } from './retry.ts';
import { postReviews } from './reviews.ts';
import { getSettings, postSettings } from './settings.ts';
import { postShadowAttempt } from './shadow.ts';
import { postTts } from './tts.ts';

export type RouteDeps = {
  readonly userDb: (ctx: AuthContext) => UserDb;
  readonly now: () => Date;
  readonly reviewDb: (ctx: AuthContext) => ReviewDb;
  /** 備料用的資料入口（使用者 client，受 RLS 限制；ARCHITECTURE §4.13.2）。 */
  readonly planStore: (ctx: AuthContext) => PlanStore;
  readonly providers: Registry;
  readonly fetch: FetchLike;
  /** POST /tts 用的資料入口（使用者 client，受 RLS 限制；ARCHITECTURE §4.19）。 */
  readonly ttsStore: (ctx: AuthContext) => TtsStore;
  /** GET／POST /settings 與本月付費用量（使用者 client；付費同意經 secret 金鑰；ARCHITECTURE §4.15）。 */
  readonly settingsStore: (ctx: AuthContext) => SettingsStore;
  /** POST /evening/answers 用的資料入口（使用者 client，受 RLS 限制；ARCHITECTURE §4.16.0）。 */
  readonly eveningStore: (ctx: AuthContext) => EveningStore;
  /** POST／DELETE /resume 用的資料入口（使用者 client，受 RLS 限制；ARCHITECTURE §4.9、§4.21）。 */
  readonly resumeStore: (ctx: AuthContext) => ResumeStore;
  /** POST /cards*：建卡、讀卡、補齊的資料入口（使用者 client，受 RLS 限制；ARCHITECTURE §4.17、§4.22）。 */
  readonly cardDb: (ctx: AuthContext) => CardDb;
  /** POST /shadow/attempts：讀跟讀題、上傳錄音、寫 `shadow_attempt`（使用者 client，受 RLS 限制；ARCHITECTURE §4.18.1）。 */
  readonly shadowStore: (ctx: AuthContext) => ShadowStore;
  /** 單行 log（不含使用者文字、路徑；§4.19）。 */
  readonly log: (line: string) => void;
  /** 只由路由器在路徑含 `:參數` 時帶入（已驗證是 UUID；§5.1.1）。 */
  readonly params?: Readonly<Record<string, string>>;
};
export type Route = (req: Request, ctx: AuthContext, deps: RouteDeps) => Promise<Response>;
export type RouteKey =
  | 'GET /health'
  | 'POST /checkins'
  | 'POST /reviews'
  | 'POST /plan/today'
  | 'POST /noon/today'
  | 'POST /tts'
  | 'POST /shadow/attempts'
  | 'POST /evening/answers'
  | 'POST /evening/answers/:id/diagnose'
  | 'POST /evening/answers/:id/chunks'
  | 'POST /retry/:answerId'
  | 'POST /evening/upgrade'
  | 'GET /settings'
  | 'POST /settings'
  | 'POST /resume'
  | 'DELETE /resume'
  | 'POST /cards'
  | 'POST /cards/lookup'
  | 'POST /cards/generate'
  | 'POST /cards/:id/enrich';

export type RouterDeps = {
  readonly auth: Result<RequireUserDeps, AppError>;
  readonly routeDeps: Result<RouteDeps, AppError>;
  readonly allowedOrigins: readonly string[];
  readonly keyPresence: KeyPresence;
  readonly log: (line: string) => void;
};

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

const health = (): Promise<Response> => {
  const body: HealthResponse = { ok: true };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS }));
};

/** 沒有公開路由：每一條都只會在 requireUser 成功後被呼叫。 */
export const ROUTES: Readonly<Record<RouteKey, Route>> = {
  'GET /health': health,
  'POST /checkins': postCheckins,
  'POST /reviews': postReviews,
  'POST /plan/today': postPlanToday,
  'POST /noon/today': postNoonToday,
  'POST /tts': postTts,
  'POST /shadow/attempts': postShadowAttempt,
  'POST /evening/answers': postEveningAnswer,
  'POST /evening/answers/:id/diagnose': postEveningDiagnose,
  'POST /evening/answers/:id/chunks': postEveningChunks,
  'POST /retry/:answerId': postRetry,
  'POST /evening/upgrade': postEveningUpgrade,
  'GET /settings': getSettings,
  'POST /settings': postSettings,
  'POST /resume': postResume,
  'DELETE /resume': deleteResume,
  'POST /cards': postCards,
  'POST /cards/lookup': postCardsLookup,
  'POST /cards/generate': postCardsGenerate,
  'POST /cards/:id/enrich': postCardEnrich,
};

const PATH_PREFIX = /^(?:\/functions\/v1)?(?:\/api)?(\/.*)$/;

/** 去掉可有可無的 /functions/v1 與 /api 前綴（不得用 endsWith）。 */
export function routePath(pathname: string): string {
  return PATH_PREFIX.exec(pathname)?.[1] ?? pathname;
}

const ROUTE_KEYS = Object.keys(ROUTES).filter((k): k is RouteKey => k in ROUTES);

/**
 * 路由比對（ARCHITECTURE §5.1.1）：method 相同、段數相同；固定段完全相同；`:參數` 只比對一段且必須是 UUID。
 * 形狀不對（不是 UUID、多一段或少一段含尾端 `/`、method 不對）回 null → 呼叫端回 unknown route。
 */
export function matchRoute(
  method: string,
  path: string,
): { readonly key: RouteKey; readonly params: Readonly<Record<string, string>> } | null {
  const given = path.split('/');
  for (const key of ROUTE_KEYS) {
    const space = key.indexOf(' ');
    if (key.slice(0, space) !== method) continue;
    const pattern = key.slice(space + 1).split('/');
    if (pattern.length !== given.length) continue;
    const params: Record<string, string> = {};
    const matched = pattern.every((seg, i) => {
      const actual = given[i] ?? '';
      if (!seg.startsWith(':')) return seg === actual;
      if (!z.uuid().safeParse(actual).success) return false;
      params[seg.slice(1)] = actual;
      return true;
    });
    if (matched) return { key, params };
  }
  return null;
}

function corsHeaders(req: Request, allowedOrigins: readonly string[]): Headers {
  const headers = new Headers({ Vary: 'Origin' });
  const origin = req.headers.get('Origin');
  if (origin !== null && allowedOrigins.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Headers', 'authorization, x-client-info, apikey, content-type');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  }
  return headers;
}

function errorResponse(e: AppError, cors: Headers): Response {
  const headers = new Headers(cors);
  headers.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(toApiErrorBody(e)), { status: httpStatusOf(e), headers });
}

function withCors(res: Response, cors: Headers): Response {
  const headers = new Headers(res.headers);
  cors.forEach((value, name) => {
    headers.set(name, value);
  });
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function createRouter(deps: RouterDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    deps.log(formatAdr010EnvLine(deps.keyPresence));
    const cors = corsHeaders(req, deps.allowedOrigins);
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (!deps.auth.ok) return errorResponse(deps.auth.error, cors);

      const user = await requireUser(req, deps.auth.value);
      if (!user.ok) return errorResponse(user.error, cors);

      const matched = matchRoute(req.method, routePath(new URL(req.url).pathname));
      if (matched === null) {
        return errorResponse(
          {
            kind: 'validation',
            message: 'unknown route',
            issues: [{ path: 'route', message: 'unknown route' }],
          },
          cors,
        );
      }
      const { key, params } = matched;
      // health 不使用 deps：routeDeps 載入失敗時仍要回 200。
      if (key === 'GET /health') return withCors(await health(), cors);
      if (!deps.routeDeps.ok) return errorResponse(deps.routeDeps.error, cors);
      // 路徑參數經 `deps.params` 交給 handler（不改 Route 簽名）；沒有參數的路由不帶這個欄位。
      const routeDeps = Object.keys(params).length === 0 ? deps.routeDeps.value : { ...deps.routeDeps.value, params };
      return withCors(await ROUTES[key](req, user.value, routeDeps), cors);
    } catch (e) {
      deps.log(`api-handler-error name=${e instanceof Error ? e.name : 'unknown'}`);
      return errorResponse({ kind: 'internal', message: 'unhandled error' }, cors);
    }
  };
}
