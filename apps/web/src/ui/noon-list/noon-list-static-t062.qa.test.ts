// QA 探針（T-062）：ui/noon-list 與 error-messages 的靜態規則（AC-T62-14；noon-static QA-13 的錄音規則延伸）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>(['./**/*.ts', './**/*.tsx', '!./**/*.test.*', '!./test/**'], { query: '?raw', import: 'default', eager: true });
const cssFiles = Object.keys(import.meta.glob('./**/*.css'));
const css: Record<string, string> = Object.fromEntries(cssFiles.map((f) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')]));
const errorMessages = import.meta.glob<string>('../error-messages.ts', { query: '?raw', import: 'default', eager: true });

describe('T-062 QA: static rules', () => {
  it('(QA-T62-39) (AC-T62-14) production files in ui/noon-list and ui/error-messages.ts import no features, recorder/audio, supabase-js, call no fetch and use no Math.random', () => {
    const all = { ...sources, ...errorMessages };
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(6);
    for (const [file, text] of Object.entries(all)) {
      expect(text, file).not.toMatch(/from\s+['"][^'"]*features\//u);
      expect(text, file).not.toMatch(/from\s+['"][^'"]*(?:audio|recorder|pending-recordings)[^'"]*['"]/u);
      expect(text, file).not.toMatch(/@supabase\//u);
      expect(text, file).not.toMatch(/\bfetch\s*\(/u);
      expect(text, file).not.toMatch(/Math\.random/u);
      expect(text, file).not.toMatch(/eslint-disable|@ts-ignore|as unknown as/u);
    }
  });

  it('(QA-T62-40) (AC-T62-14) CSS: gold only in the .retry rule; every animation/transition sits inside prefers-reduced-motion: no-preference; colours come from tokens', () => {
    const entries = Object.entries(css);
    expect(entries.length).toBeGreaterThan(0);
    for (const [file, text] of entries) {
      const rules = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/gu)];
      for (const m of rules) {
        const selector = (m[1] ?? '').trim();
        const body = m[2] ?? '';
        if (body.includes('--color-gold')) expect(selector, file).toBe('.retry');
      }
      const motionStart = text.indexOf('@media (prefers-reduced-motion: no-preference)');
      const outside = motionStart === -1 ? text : text.slice(0, motionStart);
      expect(outside, file).not.toMatch(/\b(?:animation|transition)\s*:/u);
      expect(text, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/iu);
      expect(text, file).not.toMatch(/^\s*--[a-z-]+\s*:/mu);
    }
  });
});
