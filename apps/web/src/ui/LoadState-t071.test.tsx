// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../test/setup';
import { PlanLoading } from './LoadState';

/** 本檔位於 apps/web/src/ui/，往上四層是 repo 根；路徑以字串相接。 */
const THIS_FILE = fileURLToPath(new URL(import.meta.url));
const REPO_ROOT = `${THIS_FILE.slice(0, THIS_FILE.lastIndexOf('/') + 1)}../../../../`;
const readRepo = (rel: string): string => readFileSync(`${REPO_ROOT}${rel}`, 'utf8');

describe('T-071 讀取中狀態', () => {
  it('(AC-T71-8) (TC-9) 「讀取中」區塊 aria-busy、只有骨架線，樣式只用 token、可收縮（360 與 1280 寬都不會撐出橫向捲動）', () => {
    render(<PlanLoading />);
    const block = screen.getByRole('status');
    expect(block.getAttribute('aria-busy')).toBe('true');
    expect(block.textContent).toBe('讀取中');
    const css = readRepo('apps/web/src/ui/LoadState.module.css');
    const rule = /\.loading \{([^}]*)\}/u.exec(css)?.[1] ?? '';
    expect(rule).toContain('min-width: 0');
    expect(rule).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|\d+px/iu);
    expect(css).toContain('.skelLine');
  });

  it('(AC-T71-10) (TC-12) 播放器與 tts-resolve 本身不變：不認識兩個快取；快取模組不放進 audio/', () => {
    for (const rel of ['apps/web/src/audio/player.ts', 'apps/web/src/api/tts-resolve.ts']) {
      const text = readRepo(rel);
      expect(text).not.toContain('tts-cache');
      expect(text).not.toContain('plan-cache');
    }
    expect(readRepo('apps/web/src/api/tts-cache.ts')).not.toMatch(/localStorage|indexedDB|caches\./u);
    expect(readRepo('apps/web/src/api/plan-cache.ts')).not.toMatch(/localStorage|indexedDB|caches\./u);
  });
});
