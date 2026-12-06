import { httpStatusOf, toApiErrorBody, type AppError, type HealthResponse, type Result } from '@english-coach/contracts';
import { formatAdr010EnvLine, type KeyPresence } from '../_shared/config/env.ts';
import { requireUser, type AuthContext, type RequireUserDeps } from '../_shared/db/auth.ts';
import type { EveningStore } from '../_shared/db/evening-store.ts';
import type { PlanStore } from '../_shared/db/plan-store.ts';
import type { ResumeStore } from '../_shared/db/resume-store.ts';
import type { ReviewDb } from '../_shared/db/reviews.ts';
import type { SettingsStore } from '../_shared/db/settings-store.ts';
import type { TtsStore } from '../_shared/db/tts-store.ts';
import type { UserDb } from '../_shared/db/user-db.ts';
import type { FetchLike } from '../_shared/news/http.ts';
import type { Registry } from '../_shared/providers/registry.ts';
import { postCheckins } from './checkins.ts';
import { postEveningAnswer } from './evening/answers.ts';
import { postNoonToday } from './noon.ts';
import { postPlanToday } from './plan.ts';
import { deleteResume, postResume } from './resume.ts';
import { postReviews } from './reviews.ts';
import { getSettings, postSettings } from './settings.ts';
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
  /** 單行 log（不含使用者文字、路徑；§4.19）。 */
  readonly log: (line: string) => void;
};
export type Route = (req: Request, ctx: AuthContext, deps: RouteDeps) => Promise<Response>;
export type RouteKey =
  | 'GET /health'
  | 'POST /checkins'
  | 'POST /reviews'
  | 'POST /plan/today'
  | 'POST /noon/today'
  | 'POST /tts'
  | 'POST /evening/answers'
  | 'GET /settings'
  | 'POST /settings'
  | 'POST /resume'
  | 'DELETE /resume';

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
  'POST /evening/answers': postEveningAnswer,
  'GET /settings': getSettings,
  'POST /settings': postSettings,
  'POST /resume': postResume,
  'DELETE /resume': deleteResume,
};

const PATH_PREFIX = /^(?:\/functions\/v1)?(?:\/api)?(\/.*)$/;

/** 去掉可有可無的 /functions/v1 與 /api 前綴（不得用 endsWith）。 */
export function routePath(pathname: string): string {
  return PATH_PREFIX.exec(pathname)?.[1] ?? pathname;
}

function isRouteKey(key: string): key is RouteKey {
  return Object.keys(ROUTES).includes(key);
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

      const key = `${req.method} ${routePath(new URL(req.url).pathname)}`;
      if (!isRouteKey(key)) {
        return errorResponse(
          {
            kind: 'validation',
            message: 'unknown route',
            issues: [{ path: 'route', message: 'unknown route' }],
          },
          cors,
        );
      }
      // health 不使用 deps：routeDeps 載入失敗時仍要回 200。
      if (key === 'GET /health') return withCors(await health(), cors);
      if (!deps.routeDeps.ok) return errorResponse(deps.routeDeps.error, cors);
      return withCors(await ROUTES[key](req, user.value, deps.routeDeps.value), cors);
    } catch (e) {
      deps.log(`api-handler-error name=${e instanceof Error ? e.name : 'unknown'}`);
      return errorResponse({ kind: 'internal', message: 'unhandled error' }, cors);
    }
  };
}
