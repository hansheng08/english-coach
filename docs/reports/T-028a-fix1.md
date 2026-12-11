# T-028a-fix1 報告

## 完成摘要
- `vad.ts`：有聲音判斷由 `>` 改為 `>=`，剛好大 10 dB 的格子算有聲音（AC-T28-24）。
- `vadConfigFor`：參數放寬為 `number | null`；不是正的有限數時 `minVoicedMs` 用上限 1000，不 throw（AC-T28-28）。
- `level-meter.ts`：建立失敗時除了停 track，也呼叫已建立 context 的 `close()`；`stop()` 中 `disconnect` 丟錯仍會停 track 並 `close()`；`close()` 失敗不影響回傳（AC-T28-27）。
- 新增測試 TC-8、TC-9、TC-11（vad）與 TC-10（level-meter 兩例）；既有測試未動。
- 本機 `pnpm check` 通過，`pnpm check:ac` 為 `ac-precheck: OK`。測試數字以 CI 為準。

## 變更檔案
- `apps/web/src/audio/vad.ts`
- `apps/web/src/audio/vad.test.ts`
- `apps/web/src/audio/level-meter.ts`
- `apps/web/src/audio/level-meter.test.ts`
- `docs/reports/T-028a-fix1.md`

## 設計決定
- `createContext` 自己丟錯時沒有 context 可關，所以 `context` 型別為 `MeterContext | undefined`，只在已建立時才 `close()`。
- `close()` 同步丟錯也用 try/catch 吞掉，符合「失敗不影響回傳」。

## 未完成事項
- 無。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：0 次
- 被擋的指令：無
- 後續處理：無
