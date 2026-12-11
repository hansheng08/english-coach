import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { NewsChunk } from '@english-coach/contracts';
import { CARD_FLIP_BELOW_PX, CARD_GAP_PX, CARD_WIDTH_PX, LOOKUP_DEBOUNCE_MS, LOOKUP_MAX_CHARS, WIDE_MIN_PX, readSelection } from './selection';
import type { SelectionTarget } from './selection';

type Pointer = 'touch' | 'mouse' | null;

function isTouchMode(last: Pointer): boolean {
  if (last === 'touch') return true;
  if (window.innerWidth < WIDE_MIN_PX) return true;
  if (last === 'mouse') return false;
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * 監看文章內文的反白（`morning.md` 增補 §1）：選取停下 `LOOKUP_DEBOUNCE_MS` 且手指／滑鼠已放開，才產生新的 `target`；
 * 選取改變就重新計時，所以只會有最後一次。選取被清掉時 `target` 回 `null`，除非 `holdRef.current` 為 true（收錄卡不自動消失）。
 */
export function useSelectionTarget(opts: {
  readonly enabled: boolean;
  readonly textRef: RefObject<HTMLElement | null>;
  readonly layoutRef: RefObject<HTMLElement | null>;
  readonly sentences: readonly string[];
  readonly chunks: readonly NewsChunk[];
  readonly holdRef: RefObject<boolean>;
}): { readonly target: SelectionTarget | null; readonly dismiss: (clearSelection: boolean) => void } {
  const { enabled, textRef, layoutRef, sentences, chunks, holdRef } = opts;
  const [target, setTarget] = useState<SelectionTarget | null>(null);
  const nextId = useRef(1);

  useEffect(() => {
    if (!enabled) {
      setTarget(null);
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pressed = false;
    let pointer: Pointer = null;

    const evaluate = (): void => {
      timer = undefined;
      if (pressed) return;
      const read = readSelection(window.getSelection(), textRef.current, sentences, chunks);
      if (read === null) {
        if (!holdRef.current) setTarget(null);
        return;
      }
      const layout = layoutRef.current?.getBoundingClientRect();
      const layoutLeft = layout?.left ?? 0;
      const layoutTop = layout?.top ?? 0;
      const layoutWidth = layout?.width ?? window.innerWidth;
      const above = window.innerHeight - read.rect.bottom < CARD_FLIP_BELOW_PX;
      const left = Math.max(0, Math.min(read.rect.left - layoutLeft, layoutWidth - CARD_WIDTH_PX));
      const top = (above ? read.rect.top - CARD_GAP_PX : read.rect.bottom + CARD_GAP_PX) - layoutTop;
      const touch = isTouchMode(pointer);
      // 同一個選取（例如按查詢列上的按鈕後又收到 pointerup）不換 target，免得查詢與收錄狀態被重設。
      setTarget((prev) => {
        if (prev !== null && prev.text === read.text && prev.sentence === read.sentence) return prev;
        const id = nextId.current;
        nextId.current += 1;
        return {
          id,
          text: read.text,
          chunk: read.chunk,
          tooLong: read.text.length > LOOKUP_MAX_CHARS,
          sentence: read.sentence,
          touch,
          anchor: { left, top, above },
        };
      });
    };

    const schedule = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(evaluate, LOOKUP_DEBOUNCE_MS);
    };
    const onChange = (): void => {
      // 選取被清掉時馬上收起（不用等 500 ms）；收錄卡（hold）不收。
      const sel = window.getSelection();
      if ((sel === null || sel.isCollapsed) && !holdRef.current) {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        setTarget(null);
        return;
      }
      schedule();
    };
    const onDown = (): void => {
      pressed = true;
    };
    const onUp = (e: Event): void => {
      pressed = false;
      const kind = (e as { pointerType?: unknown }).pointerType;
      pointer = kind === 'mouse' ? 'mouse' : kind === 'touch' || kind === 'pen' ? 'touch' : pointer;
      schedule();
    };
    document.addEventListener('selectionchange', onChange);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener('selectionchange', onChange);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
    };
  }, [enabled, textRef, layoutRef, sentences, chunks, holdRef]);

  const dismiss = useCallback((clearSelection: boolean) => {
    setTarget(null);
    if (clearSelection) window.getSelection()?.removeAllRanges();
  }, []);

  return { target, dismiss };
}
