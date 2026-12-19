import { PlanDateSchema } from '@english-coach/contracts';
import type { WeeklyMetric } from '@english-coach/contracts';
import { describe, expect, it } from 'vitest';
import { chartPoints, linePath, niceMax, weekLabel, xOf, yOf, yTicks } from './chart';
import type { ChartBox } from './chart';

const BOX: ChartBox = { width: 200, height: 120, left: 20, right: 10, top: 10, bottom: 20, yMin: 0, yMax: 60 };

const row = (i: number, over: Partial<WeeklyMetric> = {}): WeeklyMetric => ({
  weekStart: PlanDateSchema.parse(`2026-0${String(1 + Math.floor(i / 4))}-${String(1 + (i % 4) * 7).padStart(2, '0')}`),
  masteredNew: 1,
  masteredCumulative: i * 5,
  firstAnswerCount: 1,
  pauseFillerPerMinute: 4,
  pauseFillerCountAvg: 8,
  wpmAvg: 100,
  noScriptChunkTargets: 4,
  noScriptChunkSpoken: 2,
  noScriptChunkSpokenRate: 0.5,
  ...over,
});

describe('chart geometry', () => {
  it('(AC-T45-2) (TC-2) x spreads the weeks over the plot area and y puts yMin at the bottom and yMax at the top', () => {
    expect(xOf(BOX, 0, 12)).toBe(20);
    expect(xOf(BOX, 11, 12)).toBe(190);
    expect(xOf(BOX, 0, 1)).toBe(105);
    expect(yOf(BOX, 0)).toBe(100);
    expect(yOf(BOX, 60)).toBe(10);
    expect(yOf(BOX, 30)).toBe(55);
  });

  it('(AC-T45-3) (TC-3) chartPoints returns null for the weeks whose value is null (the 3rd and 7th) and a point for all the others', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row(i, i === 2 || i === 6 ? { noScriptChunkSpokenRate: null } : {}));
    const points = chartPoints(rows, (r) => (r.noScriptChunkSpokenRate === null ? null : r.noScriptChunkSpokenRate * 100), { ...BOX, yMax: 100 });
    expect(points).toHaveLength(12);
    expect(points[2]).toBeNull();
    expect(points[6]).toBeNull();
    expect(points.filter((p) => p !== null)).toHaveLength(10);
    expect(points[0]).toEqual({ x: 20, y: 55, value: 50 });
  });

  it('(AC-T45-3) (TC-3) linePath breaks the line at a null week: one M per run, an isolated point is only an M', () => {
    const rows = [row(0), row(1), row(2, { masteredCumulative: 1 }), row(3), row(4)];
    const withNull = chartPoints(rows, (r) => (r.weekStart === rows[2]?.weekStart ? null : r.masteredCumulative), BOX);
    const d = linePath(withNull);
    expect(d.match(/M/g)).toHaveLength(2);
    expect(d.match(/L/g)).toHaveLength(2);
    expect(linePath([null, null])).toBe('');
    expect(linePath(chartPoints([row(0), row(1)],(r) => (r.masteredCumulative === 0 ? null : r.masteredCumulative), BOX))).toMatch(/^M\S+ \S+$/);
  });

  it('(AC-T45-2) (TC-2) yTicks gives intervals + 1 grid lines and niceMax rounds up to a multiple of the intervals with a floor', () => {
    const ticks = yTicks(BOX, 4);
    expect(ticks.map((t) => t.value)).toEqual([0, 15, 30, 45, 60]);
    expect(ticks[0]?.y).toBe(100);
    expect(niceMax(48, 4, 60)).toBe(60);
    expect(niceMax(61, 4, 60)).toBe(64);
    expect(niceMax(0, 4, 4)).toBe(4);
    expect(niceMax(9, 4, 4)).toBe(12);
  });

  it('(AC-T45-2) (TC-2) weekLabel is month/day without zero padding', () => {
    expect(weekLabel(PlanDateSchema.parse('2026-11-23'))).toBe('11/23');
    expect(weekLabel(PlanDateSchema.parse('2026-01-05'))).toBe('1/5');
  });
});
