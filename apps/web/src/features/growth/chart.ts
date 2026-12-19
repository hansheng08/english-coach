// 成長曲線的純函式（T-045、growth.md §1）：把每週的數字換成 SVG 座標。不碰 DOM、不用亂數。
import type { PlanDate, WeeklyMetric } from '@english-coach/contracts';

/** 圖的座標盒：viewBox 是 `width × height`，繪圖區是四邊內縮之後的範圍；`yMin`～`yMax` 對到繪圖區的下緣到上緣。 */
export type ChartBox = {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly yMin: number;
  readonly yMax: number;
};

export type Point = { readonly x: number; readonly y: number; readonly value: number };

/** `value` 對到的 y 座標（值越大越往上）。 */
export function yOf(box: ChartBox, value: number): number {
  const span = box.yMax - box.yMin;
  const ratio = span <= 0 ? 0 : (value - box.yMin) / span;
  return box.height - box.bottom - ratio * (box.height - box.top - box.bottom);
}

/** 第 `index` 個（共 `count` 個）週的 x 座標；只有一個時放在繪圖區中間。 */
export function xOf(box: ChartBox, index: number, count: number): number {
  const inner = box.width - box.left - box.right;
  return count <= 1 ? box.left + inner / 2 : box.left + (inner * index) / (count - 1);
}

/** 每一週一個點；`pick` 回 `null`（沒有作答、目標數為 0）的週回 `null`，不畫點、線斷開。 */
export function chartPoints(
  rows: readonly WeeklyMetric[],
  pick: (r: WeeklyMetric) => number | null,
  box: ChartBox,
): readonly (Point | null)[] {
  return rows.map((row, index) => {
    const value = pick(row);
    return value === null ? null : { x: xOf(box, index, rows.length), y: yOf(box, value), value };
  });
}

const round = (n: number): string => String(Math.round(n * 100) / 100);

/** 折線的 `d`：遇到 `null` 就斷開，下一個點重新從 `M` 開始。 */
export function linePath(points: readonly (Point | null)[]): string {
  let d = '';
  let drawing = false;
  for (const p of points) {
    if (p === null) {
      drawing = false;
      continue;
    }
    d += `${drawing ? 'L' : 'M'}${round(p.x)} ${round(p.y)} `;
    drawing = true;
  }
  return d.trim();
}

/** y 軸格線：`intervals` 段、`intervals + 1` 條（含 `yMin`）。 */
export function yTicks(box: ChartBox, intervals: number): readonly { readonly value: number; readonly y: number }[] {
  return Array.from({ length: intervals + 1 }, (_, i) => {
    const value = box.yMin + ((box.yMax - box.yMin) * i) / intervals;
    return { value, y: yOf(box, value) };
  });
}

/** 把資料最大值往上補到能被 `intervals` 整除的整數（至少 `floor`），讓格線落在整數上。 */
export function niceMax(max: number, intervals: number, floor: number): number {
  const wanted = Math.max(max, floor);
  return Math.ceil(wanted / intervals) * intervals;
}

/** 週一日期的 x 軸標籤：`11/23`。 */
export function weekLabel(date: PlanDate): string {
  const [, month = '', day = ''] = date.split('-');
  return `${String(Number(month))}/${String(Number(day))}`;
}
