# T-043b-fix1 報告

## 完成摘要
- 只改 `test/e2e/t043.spec.ts`：把 TC-11 原本一條測試拆成兩條獨立 `test(...)`，一條測 `not_configured`，一條測 `paid_not_allowed`。
- 每條測試用 Playwright 各自新建的 `page`／browser context，IndexedDB 不會殘留前一情境的待送錄音，第二段不再等不到「開始錄音」。
- 兩條名稱都保留 `(AC-T43-10) (TC-11)`；原有四個斷言全數保留，沒有加大逾時、沒有 skip／only。

## 設計決定
- 不手動清 IndexedDB：拆測試即可隔離，且不動產品行為（EveningSession 偵測到未送錄音就還原錯誤卡，是規格行為）。

## 變更檔案
- `test/e2e/t043.spec.ts`
- `docs/reports/T-043b-fix1.md`

## 未完成事項
- 本機 `pnpm e2e test/e2e/t043.spec.ts` 跑不了：此環境沒有安裝 Playwright 的 chromium（`browserType.launch: Executable doesn't exist`），依規定不自行安裝。e2e 與 ac-coverage 以 PR CI 為準。
- `pnpm check` 與 `pnpm check:ac` 已通過。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：`pnpm e2e test/e2e/t043.spec.ts --reporter=list 2>&1 | grep -nE "passed|failed|…" | head -30`（grep／head 管線被 pushguard 擋下）
- 後續處理：停止該做法，改用不帶 grep 的 `tail` 重跑同一指令讀輸出，沒有拆開重送被擋的指令。
