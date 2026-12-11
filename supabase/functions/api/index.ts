import { map } from '@english-coach/contracts';
import { denoEnv } from '../_shared/config/deno-env.ts';
import { keyPresence, loadAllowedOrigins, loadSupabaseEnv, loadSupabaseSecretEnv } from '../_shared/config/env.ts';
import { createGetClaimsVerifier } from '../_shared/db/auth.ts';
import { createCardDb } from '../_shared/db/cards.ts';
import { createEveningStore } from '../_shared/db/evening-store.ts';
import { createPlanStore } from '../_shared/db/plan-store.ts';
import { createResumeStore } from '../_shared/db/resume-store.ts';
import { createReviewDb } from '../_shared/db/reviews.ts';
import { createSettingsStore } from '../_shared/db/settings-store.ts';
import { createShadowStore } from '../_shared/db/shadow-store.ts';
import { createTtsStore } from '../_shared/db/tts-store.ts';
import { createUserDb } from '../_shared/db/user-db.ts';
import { createProviders, realFetch } from '../_shared/providers/wiring.ts';
import { createRouter } from './router.ts';

const supabaseEnv = loadSupabaseEnv(denoEnv);
// 只給付費同意（paid-consent.ts）；缺 secret 金鑰時只有「改付費同意」會回 internal，其他設定照常。
const secretEnv = loadSupabaseSecretEnv(denoEnv);

const router = createRouter({
  auth: map(supabaseEnv, (env) => ({ verifyToken: createGetClaimsVerifier(env) })),
  routeDeps: map(supabaseEnv, (env) => ({
    userDb: (ctx) => createUserDb(ctx, env),
    now: () => new Date(),
    reviewDb: (ctx) => createReviewDb(ctx, env),
    planStore: (ctx) => createPlanStore(ctx, env),
    providers: createProviders({ env: denoEnv, fetch: realFetch }),
    fetch: realFetch,
    ttsStore: (ctx) => createTtsStore(ctx, env),
    settingsStore: (ctx) => createSettingsStore(ctx, env, secretEnv),
    eveningStore: (ctx) => createEveningStore(ctx, env),
    resumeStore: (ctx) => createResumeStore(ctx, env),
    cardDb: (ctx) => createCardDb(ctx, env),
    shadowStore: (ctx) => createShadowStore(ctx, env),
    log: (line) => {
      console.log(line);
    },
  })),
  allowedOrigins: loadAllowedOrigins(denoEnv),
  keyPresence: keyPresence(denoEnv),
  log: (line) => {
    console.log(line);
  },
});

Deno.serve(router);
