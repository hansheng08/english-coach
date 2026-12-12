# T-028b-fix1 報告

## 完成摘要
- D-1：`MorningPage.tsx` 的外部 `pointerdown` 收起判斷，改為 `target` 落在「手動 +1」（`data-say="plus"`）內時不收；其他點擊、✕、Esc、播放鈕照舊收起。
- D-2：`SayBar.tsx` 非 sheet 的 `completed` 期間，主按鈕與「手動 +1」改作用在 `currentChunk(view.counts, view.active)`；狀態列文字與次數顯示仍是剛計滿那句。沒有下一個語塊時維持原句。
- 測試：TC-10 補上 `pointerdown`（「手動 +1」與「播放下一句」）；新增一條 `(AC-T28-8) (TC-2)` 測試。既有斷言與名稱未動。

## 變更檔案
- `apps/web/src/features/morning/MorningPage.tsx`
- `apps/web/src/features/morning/SayBar.tsx`
- `apps/web/src/features/morning/shadow-t028b.test.tsx`
- `docs/reports/T-028b-fix1.md`

## 設計決定
- 用 `data-say="plus"` 標記按鈕，不改文字與 aria。
- sheet 變體的行為完全不變。

## 未完成事項
- 無。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：0 次
- 被擋的指令：無
- 後續處理：不適用
