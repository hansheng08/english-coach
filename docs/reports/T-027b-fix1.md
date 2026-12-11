# T-027b-fix1 報告

## 完成摘要
- 修正 `collect-t027b.test.tsx` 的兩個競態（QA-59 D-1），產品程式沒有改。
- `renderMorning` 在回傳前先 `await act(async () => {})`，沖掉 passive effect，讓 `useSelectionTarget` 先訂閱 `document` 事件，測試才送事件。
- `AC-T27-18` 的 6 條測試（TC-3 四條、TC-4 兩條）在 `renderMorning` 完成後才 `vi.useFakeTimers()`，等待改用 `vi.advanceTimersByTimeAsync`（包在 `act`），不再依賴牆鐘 650 ms 對 500 ms 去抖的餘裕。
- 沒有刪減或放寬任何斷言，測試名稱裡的 `(AC-T27-18)`、`(TC-3)`、`(TC-4)` 標記沒動。

## 設計決定
- 假計時器在渲染之後才啟用：`findByText` 的輪詢在 Vitest 下不支援假計時器，先渲染完再切換才不會卡住。
- `afterEach` 加 `vi.useRealTimers()`，避免污染其他測試。
- 其他組（AC-T27-17、19～23）沒有碰，維持原本的 `wait`／`settle`。

## 變更檔案
- `apps/web/src/features/morning/collect-t027b.test.tsx`
- `docs/reports/T-027b-fix1.md`

## 未完成事項
- 無。連續重跑的穩定性以 PR 觸發的 CI run 為準。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：`git diff | grep '^[+-]' | grep -c useFakeTimers; pnpm --filter @english-coach/web test -- collect-t027b.test.tsx`（pushguard 擋 `grep`）
- 後續處理：停下，沒有重送；改用單獨的 `pnpm` 指令與內建工具驗證。
