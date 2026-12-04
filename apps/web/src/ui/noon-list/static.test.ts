import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import cardSource from './NoonListCard.tsx?raw';
import flowSource from './flow.ts?raw';
import noteSource from './SimplifiedNote.tsx?raw';
import hookSource from './useNoonList.ts?raw';

const cardCss = readFileSync(new URL('NoonListCard.module.css', import.meta.url), 'utf8');
const sources = { cardSource, flowSource, noteSource, hookSource };

describe('ui/noon-list static rules', () => {
  it('(AC-T62-14) (TC-22) no features import, fetch, supabase-js or recording module', () => {
    for (const [name, text] of Object.entries(sources)) {
      expect(text, name).not.toMatch(/features\//u);
      expect(text, name).not.toMatch(/\bfetch\s*\(/u);
      expect(text, name).not.toMatch(/@supabase\//u);
      expect(text, name).not.toMatch(/MediaRecorder|getUserMedia|\/audio/u);
    }
  });

  it('(AC-T62-14) (TC-22) gold appears only on the retry button; motion only under no-preference', () => {
    const gold = cardCss.split('\n').filter((line) => line.includes('--color-gold'));
    expect(gold).toHaveLength(1);
    expect(cardCss).toMatch(/\.retry \{[^}]*--color-gold/u);
    const outside = cardCss.slice(0, cardCss.indexOf('@media (prefers-reduced-motion: no-preference)'));
    expect(outside).not.toMatch(/animation|transition|@keyframes/u);
    expect(cardCss).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/iu);
  });
});
