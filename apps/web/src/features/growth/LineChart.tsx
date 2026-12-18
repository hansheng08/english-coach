import type { WeeklyMetric } from '@english-coach/contracts';
import { chartPoints, linePath, weekLabel, xOf, yOf, yTicks } from './chart';
import type { ChartBox } from './chart';
import styles from './Growth.module.css';

export type ChartSize = 'full' | 'half';

/** 手機與電腦各一個 viewBox：字級是 `--font-size-caption`，viewBox 寬度不大於畫面上的實際寬度，字不會縮小。 */
const BOXES = {
  mobile: { width: 280, height: 200, left: 38, right: 10, top: 12, bottom: 28 },
  full: { width: 720, height: 240, left: 46, right: 16, top: 14, bottom: 30 },
  half: { width: 360, height: 220, left: 42, right: 12, top: 14, bottom: 30 },
} as const;

export type Reference = { readonly value: number; readonly label: string };

export type TableColumn = { readonly header: string; readonly cell: (row: WeeklyMetric) => string };

export type LineChartProps = {
  readonly id: string;
  readonly title: string;
  /** 右上的本週數字（已格式化；沒有資料是「—」）。 */
  readonly headline: string;
  readonly definition: string;
  readonly ariaLabel: string;
  readonly rows: readonly WeeklyMetric[];
  readonly pick: (row: WeeklyMetric) => number | null;
  readonly yMax: number;
  readonly intervals: number;
  readonly format: (value: number) => string;
  /** 虛線（刻度）：金色，標籤放在左端。 */
  readonly references: readonly Reference[];
  readonly columns: readonly TableColumn[];
  readonly wide: boolean;
  readonly size: ChartSize;
};

export const EMPTY_CELL = '—';

/** x 軸標籤：電腦滿寬全標；電腦半寬從最後一週往前隔週；手機每 3 週一個加最後一週。 */
const showLabel = (index: number, count: number, wide: boolean, size: ChartSize): boolean => {
  if (!wide) return index % 3 === 0 || index === count - 1;
  if (size === 'half') return (count - 1 - index) % 2 === 0;
  return true;
};

export function LineChart(props: LineChartProps) {
  const { id, rows, pick, wide } = props;
  const base = wide ? BOXES[props.size] : BOXES.mobile;
  const box: ChartBox = { ...base, yMin: 0, yMax: props.yMax };
  const points = chartPoints(rows, pick, box);
  const lastIndex = rows.length - 1;
  const ticks = yTicks(box, props.intervals);
  const referenceValues = props.references.map((r) => r.value);
  return (
    <section className={[styles['card'], props.size === 'full' ? styles['full'] : ''].join(' ')} aria-labelledby={`${id}-title`}>
      <div className={styles['cardHead']}>
        <h2 id={`${id}-title`} className={styles['cardTitle']}>
          {props.title}
        </h2>
        <p className={styles['now']}>
          <span className={styles['nowLabel']}>本週</span>
          <strong className={styles['nowValue']}>{props.headline}</strong>
        </p>
      </div>
      <p className={styles['definition']}>{props.definition}</p>
      <svg
        className={styles['chart']}
        viewBox={`0 0 ${String(box.width)} ${String(box.height)}`}
        role="img"
        aria-label={props.ariaLabel}
        data-chart={id}
      >
        {ticks.map((t) => (
          <g key={t.value}>
            <line className={styles['grid']} x1={box.left} x2={box.width - box.right} y1={t.y} y2={t.y} />
            {referenceValues.includes(t.value) ? null : (
              <text className={styles['axis']} x={box.left - 6} y={t.y} textAnchor="end" dominantBaseline="middle">
                {props.format(t.value)}
              </text>
            )}
          </g>
        ))}
        {props.references.map((r) => {
          const y = yOf(box, r.value);
          return (
            <g key={r.value} data-reference={r.value}>
              <line className={styles['reference']} x1={box.left} x2={box.width - box.right} y1={y} y2={y} />
              <text className={styles['referenceLabel']} x={box.left - 6} y={y} textAnchor="end" dominantBaseline="middle">
                {r.label}
              </text>
            </g>
          );
        })}
        {rows.map((row, i) =>
          showLabel(i, rows.length, wide, props.size) ? (
            <text
              key={row.weekStart}
              className={styles['axis']}
              x={xOf(box, i, rows.length)}
              y={box.height - 8}
              textAnchor="middle"
              data-week={row.weekStart}
            >
              {weekLabel(row.weekStart)}
            </text>
          ) : null,
        )}
        <path className={styles['line']} d={linePath(points)} fill="none" />
        {points.map((p, i) =>
          p === null ? null : (
            <circle
              key={rows[i]?.weekStart ?? i}
              className={i === lastIndex ? styles['dotLast'] : styles['dot']}
              cx={p.x}
              cy={p.y}
              r={i === lastIndex ? 6 : 3.5}
              data-point={i}
              data-last={i === lastIndex ? 'true' : 'false'}
            />
          ),
        )}
      </svg>
      <details className={styles['details']}>
        <summary className={styles['summary']}>看每週數字</summary>
        <div className={styles['tableWrap']}>
          <table className={styles['table']}>
            <thead>
              <tr>
                <th scope="col">週（週一）</th>
                {props.columns.map((c) => (
                  <th key={c.header} scope="col">
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.weekStart}>
                  <th scope="row">{weekLabel(row.weekStart)}</th>
                  {props.columns.map((c) => (
                    <td key={c.header}>{c.cell(row)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
