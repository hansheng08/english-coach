// 成長曲線與練習紀錄的假資料（T-045，docs/design/screens/growth.md「假資料」）：只有數字與自編的句子，不含真實新聞原文。
// 昨天（offset 1）那一天就是 growth.md 的「11/26」：首答停頓 3、贅詞 6、每分鐘字數 128；無稿重答目標 3 個、講出 2 個、+20。
import { AnswerIdSchema, StoragePathSchema } from '@english-coach/contracts';
import type { AnswerId, ChunkHitEntry, DiagnosisMark, PlanDate, SeniorSentence, UpgradeChunk, WeeklyMetric } from '@english-coach/contracts';
import { addDays } from '@english-coach/domain';
import type { EveningAnswerDetail, PracticeLogDay, PracticeLogRow } from '../../../client';
import { DEMO_USER_ID } from '../demo-session';

/** 練習紀錄有資料的天數（今天往回）。超過 90 天的晚上錄音已刪。 */
export const MOCK_LOG_DAYS = 100;
const RECORDING_DAYS = 90;
const WEEKS = 12;
export const MOCK_QUESTION = 'Describe a disagreement with a process engineer and how you resolved it.';

const NEW_PER_WEEK = [0, 1, 2, 3, 4, 5, 3, 4, 6, 5, 7, 8] as const;
const PAUSE_FILLER_AVG = [null, 14.5, 13, 12.4, 11.6, 11, 10.2, null, 9.4, 8.9, 8.6, 8.2] as const;
const SPOKEN_RATE_TARGETS = [0, 0, 4, 6, 5, 7, 6, 8, 9, 7, 8, 16] as const;
const SPOKEN_RATE_SPOKEN = [0, 0, 1, 2, 2, 3, 3, 4, 5, 4, 4, 10] as const;

const mondayOf = (today: PlanDate): PlanDate => {
  const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const monday = addDays(today, -sinceMonday);
  return monday.ok ? monday.value : today;
};

/** 近 12 週（週一到本週），Mastered 累積到 48（同 `MOCK_CARD_COUNTS`）；第 2、8 週沒有首答，前兩週沒有無稿重答。 */
export function mockWeeklyMetrics(today: PlanDate): readonly WeeklyMetric[] {
  const monday = mondayOf(today);
  let cumulative = 0;
  return NEW_PER_WEEK.map((masteredNew, i) => {
    const start = addDays(monday, -7 * (WEEKS - 1 - i));
    const avg = PAUSE_FILLER_AVG[i] ?? null;
    const targets = SPOKEN_RATE_TARGETS[i] ?? 0;
    const spoken = SPOKEN_RATE_SPOKEN[i] ?? 0;
    cumulative += masteredNew;
    return {
      weekStart: start.ok ? start.value : monday,
      masteredNew,
      masteredCumulative: cumulative,
      firstAnswerCount: avg === null ? 0 : 4,
      pauseFillerPerMinute: avg === null ? null : Math.round(avg * 0.55 * 10) / 10,
      pauseFillerCountAvg: avg,
      wpmAvg: avg === null ? null : 118 + i,
      noScriptChunkTargets: targets,
      noScriptChunkSpoken: spoken,
      noScriptChunkSpokenRate: targets === 0 ? null : spoken / targets,
    };
  });
}

type Kind = 'first' | 'no_script';

const answerIdOf = (offset: number, kind: Kind): AnswerId =>
  AnswerIdSchema.parse(`00000000-0000-4000-8000-${(0xc0000 + offset * 2 + (kind === 'first' ? 0 : 1)).toString(16).padStart(12, '0')}`);

function parseAnswerId(id: AnswerId): { readonly offset: number; readonly kind: Kind } | null {
  const n = Number.parseInt(id.slice(-12), 16) - 0xc0000;
  if (!id.startsWith('00000000-0000-4000-8000-') || !Number.isInteger(n) || n < 2 || n > MOCK_LOG_DAYS * 2 + 1) return null;
  return { offset: Math.floor(n / 2), kind: n % 2 === 0 ? 'first' : 'no_script' };
}

const CATEGORIES = ['ai', 'software', 'semiconductor'] as const;

function rowsOf(offset: number): readonly PracticeLogRow[] {
  const textOnly = offset > RECORDING_DAYS;
  const first = offset === 1;
  return [
    { slot: 'morning', step: 'reading', status: 'completed', summary: { category: CATEGORIES[offset % 3] ?? null } },
    {
      slot: 'morning',
      step: 'shadowing',
      status: offset === 2 ? 'skipped' : 'completed',
      summary: offset === 2 ? { accuracy: null, speedRatio: null } : { accuracy: 0.86, speedRatio: 0.92 },
    },
    { slot: 'noon', step: 'cards', status: 'completed', summary: { cardCount: 25, minutes: 12 } },
    {
      slot: 'evening',
      step: 'first_answer',
      status: 'completed',
      summary: { answerId: answerIdOf(offset, 'first'), question: MOCK_QUESTION, pauseFillerCount: first ? 9 : 8 + (offset % 4), textOnly },
    },
    {
      slot: 'evening',
      step: 'no_script',
      status: 'completed',
      summary: { answerId: answerIdOf(offset, 'no_script'), spoken: 2, targets: 3, textOnly },
    },
  ];
}

/** `[from, to]`（含頭含尾）的假紀錄，新到舊；今天沒有資料。 */
export function mockPracticeLog(today: PlanDate, from: PlanDate, to: PlanDate): readonly PracticeLogDay[] {
  const days: PracticeLogDay[] = [];
  for (let offset = 1; offset <= MOCK_LOG_DAYS; offset += 1) {
    const date = addDays(today, -offset);
    if (date.ok && date.value >= from && date.value <= to) days.push({ planDate: date.value, rows: rowsOf(offset) });
  }
  return days;
}

const TRANSCRIPT =
  'So um I had a disagreement with a process engineer about a recipe change. Like he wanted to skip the qualification run but I pushed back on it. I walked him through the yield data and we met in the middle on a shorter run. Actually it work well and um you know the line stayed stable.';
const RETELL =
  'I had a disagreement with a process engineer. I pushed back on skipping the qualification run and I walked him through the yield data.';

const wordsOf = (text: string): readonly string[] => text.split(/\s+/);

/** 第 `n` 次出現的字（從 0 數）的字序號。 */
function indexOfWord(words: readonly string[], word: string, n = 0): number {
  let seen = -1;
  const at = words.findIndex((w) => {
    if (w.replace(/[.,]/g, '').toLowerCase() === word) seen += 1;
    return seen === n;
  });
  return at < 0 ? 0 : at;
}

function firstMarks(words: readonly string[]): readonly DiagnosisMark[] {
  const filler = (at: number, len = 1): DiagnosisMark => ({ type: 'filler', span: { start: at, end: at + len }, suggestion: null });
  return [
    filler(indexOfWord(words, 'so')),
    filler(indexOfWord(words, 'um', 0)),
    filler(indexOfWord(words, 'like')),
    filler(indexOfWord(words, 'actually')),
    filler(indexOfWord(words, 'um', 1)),
    filler(indexOfWord(words, 'you'), 2),
    { type: 'grammar', span: { start: indexOfWord(words, 'work'), end: indexOfWord(words, 'work') + 1 }, suggestion: 'work → worked' },
    { type: 'plain', span: { start: indexOfWord(words, 'skip'), end: indexOfWord(words, 'skip') + 1 }, suggestion: 'skip → bypass' },
  ];
}

const SENIOR: readonly SeniorSentence[] = [
  { text: 'I disagreed with a process engineer about a recipe change, and I pushed back on skipping the qualification run.', source: null },
  { text: 'I walked him through the yield data, and we met in the middle on a shorter run.', source: null },
  { text: 'It worked well, and the line stayed stable.', source: null },
];

const UPGRADES: readonly UpgradeChunk[] = [
  { chunk: 'pushed back on', meaning_zh: '提出反對', example_en: 'I pushed back on the deadline.', senior_index: 0 },
  { chunk: 'walked him through', meaning_zh: '帶他走過一遍', example_en: 'I walked him through the plan.', senior_index: 1 },
  { chunk: 'met in the middle', meaning_zh: '各退一步', example_en: 'We met in the middle.', senior_index: 1 },
];

const HITS: readonly ChunkHitEntry[] = [
  { target: 'pushed back on', level: 'full', matchedText: 'pushed back on' },
  { target: 'walked him through', level: 'full', matchedText: 'walked him through' },
  { target: 'met in the middle', level: 'none', matchedText: null },
];

/** 單次頁的假答案；`id` 不是這組假資料的回 `null`。 */
export function mockEveningAnswer(today: PlanDate, id: AnswerId): EveningAnswerDetail | null {
  const parsed = parseAnswerId(id);
  const date = parsed === null ? null : addDays(today, -parsed.offset);
  if (parsed === null || date === null || !date.ok) return null;
  const textOnly = parsed.offset > RECORDING_DAYS;
  const expires = addDays(date.value, RECORDING_DAYS);
  const common = {
    id,
    planDate: date.value,
    createdAt: `${date.value}T20:30:00+08:00`,
    question: MOCK_QUESTION,
    sttProvider: 'groq' as const,
    llmModel: 'gemini-3.5-flash-lite' as const,
    audioPath: textOnly ? null : StoragePathSchema.parse(`${DEMO_USER_ID}/evening/${'0'.repeat(8)}-0000-4000-8000-${String(parsed.offset).padStart(12, '0')}.webm`),
    audioExpiresAt: `${expires.ok ? expires.value : date.value}T20:30:00+08:00`,
  };
  if (parsed.kind === 'first') {
    const words = wordsOf(TRANSCRIPT);
    return {
      ...common,
      kind: 'first',
      transcript: TRANSCRIPT,
      words,
      pauseAfter: [indexOfWord(words, 'change'), indexOfWord(words, 'run'), indexOfWord(words, 'run', 1)],
      marks: firstMarks(words),
      senior: SENIOR,
      upgradeChunks: UPGRADES,
      pauseCount: 3,
      fillerCount: 6,
      wpm: 128,
      hits: null,
    };
  }
  return {
    ...common,
    kind: 'no_script',
    transcript: RETELL,
    words: wordsOf(RETELL),
    pauseAfter: [],
    marks: [],
    senior: [],
    upgradeChunks: [],
    pauseCount: null,
    fillerCount: null,
    wpm: null,
    hits: HITS,
  };
}
