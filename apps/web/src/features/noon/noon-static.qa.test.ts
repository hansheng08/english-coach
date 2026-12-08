import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import appSrc from '../../App.tsx?raw';
import choiceSrc from './ChoiceQuestion.tsx?raw';
import errorsSrc from './errors.ts?raw';
import styles from './Noon.module.css';
import noonPageSrc from './NoonPage.tsx?raw';
import orderSrc from './OrderQuestion.tsx?raw';
import partsSrc from './parts.tsx?raw';
import recallSrc from './RecallQuestion.tsx?raw';
import sessionSrc from './session.ts?raw';

// QA static probes for T-033 layout, motion and the no-microphone rule.
// TS/TSX sources use ?raw; the CSS module is imported so run-mutants keeps this file in the graph.
// Vite does not treat Noon.module.css?raw as a string, so the CSS text is read from disk.

const readNoonCss = (): string => readFileSync(new URL('Noon.module.css', import.meta.url), 'utf8');

describe('T-033 QA static noon page rules', () => {
  it('(QA-11) (AC-T33-10) (TC-13) the stylesheet uses a 900px desktop breakpoint, a 340px rail token, 48px tap targets and a fixed action bar only below that breakpoint', () => {
    expect(styles['actionbar']).toBeTruthy();
    expect(styles['option']).toBeTruthy();
    expect(readNoonCss()).toContain('@media (min-width: 900px)');
    expect(readNoonCss()).toContain('grid-template-columns: minmax(0, 1fr) var(--space-rail)');
    expect(readNoonCss()).toMatch(/\.option,\s*\n\.tile \{[^}]*min-width: var\(--space-tap-min\);/u);
    expect(readNoonCss()).toMatch(/\.option,\s*\n\.tile \{[^}]*min-height: var\(--space-tap-min\);/u);
    expect(readNoonCss()).toMatch(/\.rateBtn \{[^}]*min-height: var\(--space-14\);/u);
    expect(readNoonCss()).toMatch(/\.actionbar \{[^}]*position: fixed;/u);
    const desktop = readNoonCss().split('@media (min-width: 900px)')[1] ?? '';
    expect(desktop).toMatch(/\.actionbar \{[^}]*position: static;/u);
  });

  it('(QA-12) (AC-T33-11) (TC-14) gold is only on the progress fill, the soft notice and the primary action; motion is gated on prefers-reduced-motion: no-preference', () => {
    const goldLines = readNoonCss()
      .split('\n')
      .map((line, i) => [i + 1, line] as const)
      .filter(([, line]) => line.includes('--color-gold') && !line.trim().startsWith('/*'));
    expect(goldLines.map(([, line]) => line.trim())).toEqual([
      'background: var(--color-gold);',
      'background: var(--color-gold-soft);',
      'background: var(--color-gold);',
    ]);
    expect(readNoonCss()).toContain('color: var(--color-on-gold);');
    expect(readNoonCss()).toContain('.meterFill {');
    expect(readNoonCss()).toContain('.notice {');
    expect(readNoonCss()).toContain('.primary {');
    expect(readNoonCss()).toContain('@media (prefers-reduced-motion: no-preference)');
    expect(readNoonCss()).not.toContain('prefers-reduced-motion: reduce');
  });

  it('(QA-13) (AC-T33-9) (TC-12) noon modules never import audio/ or call getUserMedia, and the no-mic sentence is the exact copy', () => {
    const files: ReadonlyArray<readonly [string, string]> = [
      ['NoonPage.tsx', noonPageSrc],
      ['ChoiceQuestion.tsx', choiceSrc],
      ['OrderQuestion.tsx', orderSrc],
      ['RecallQuestion.tsx', recallSrc],
      ['parts.tsx', partsSrc],
      ['session.ts', sessionSrc],
      ['errors.ts', errorsSrc],
    ];
    for (const [file, src] of files) {
      expect(src, file).not.toMatch(/from ['"][^'"]*audio\//u);
      expect(src, file).not.toContain('getUserMedia');
    }
    expect(partsSrc).toContain("export const NO_MIC_TEXT = '不用出聲・不需要麥克風'");
  });

  it('(QA-14) (AC-T33-11) (TC-14) the answer region is a status live region in every question type', () => {
    for (const [file, src] of [
      ['ChoiceQuestion.tsx', choiceSrc],
      ['OrderQuestion.tsx', orderSrc],
      ['RecallQuestion.tsx', recallSrc],
    ] as const) {
      expect(src, file).toContain('role="status"');
    }
  });

  it('(QA-18) (AC-T33-7) the app serves NoonPage at /noon behind the session gate', () => {
    expect(appSrc).toContain('path="/noon"');
    expect(appSrc).toContain('<NoonPage />');
    expect(appSrc).toContain('RequireSession');
  });

  it('(QA-19) (AC-T33-8) a full review day is 25 cards', () => {
    expect(noonPageSrc).toContain('const FULL_DAY = 25;');
  });
});
