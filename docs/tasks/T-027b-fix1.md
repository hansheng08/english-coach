# T-027b-fix1：修正 collect-t027b.test.tsx 在高負載下 AC-T27-18（TC-3、TC-4）隨機失敗（QA-59 D-1）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-027b。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-027b-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T27-18) (TC-3) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-11）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，≤60 行小修正單）｜交棒模式 C｜類型：單元測試修正（修正輪；只改測試，產品程式不改）｜修正輪次：第 1 輪（QA-59 退件 D-1，Medium；`task/T-027b` head `496be42`）｜原任務單 `docs/tasks/T-027b.md` v1.0 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，沿用 `AC-T27-18`、`TC-3`、`TC-4`。
## 分支
`task/T-027b`（沿用既有分支，從 head `496be42` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 照 run-task 第 2 步單獨執行 `git fetch origin`；再單獨執行 `git switch task/T-027b`；之後單獨執行 `git branch --show-current`，確認印出 `task/T-027b`。再單獨執行 `git log --oneline -3`：最新一筆應該是 `496be42` 或其後只屬於本單的 commit；不是就**停下**。
- 結束時只用 `git push -u origin task/T-027b`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。切換失敗或印出的不是 `task/T-027b`：**停下**，什麼都不改。
- 本任務單只在 main：先整份讀完，之後要重看就用 `git show origin/main:docs/tasks/T-027b-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- QA-59 驗收 `task/T-027b`（head `496be42`）：產品行為、畫面（五種寬度 × 淺／深 × 減少動態）、e2e 38 條與 axe 掃描全過，唯獨 `apps/web/src/features/morning/collect-t027b.test.tsx` 的 `(AC-T27-18) (TC-3)` 與 `(TC-4)` 在高負載下隨機失敗（`run-task` run 48774627680 的 post-check 亦曾失敗 1 次）。
- QA-59 以事件記錄確認根因是測試競態、非產品缺陷：`useSelectionTarget` 在 `useEffect` 裡訂閱 `document` 的 `pointerdown`／`pointerup`／`selectionchange`；`renderMorning` 只等到文章文字出現就回傳，高負載時測試先送出 `pointerdown`／`pointerup` 才訂閱。此外這幾條用真計時器 `settle()` 650 ms 對 500 ms 去抖，CPU 吃緊時餘裕（150 ms）容易被吃掉。
## 目標
只修正 `apps/web/src/features/morning/collect-t027b.test.tsx` 的測試同步與計時器問題，使 `AC-T27-18`（`TC-3`、`TC-4`）在高負載下穩定通過；不改產品程式、不放寬也不刪減任何斷言。
## 介面
不新增、不修改任何型別、API、畫面、mock、fixture、契約或 migration。
## 驗收標準
- **AC-T27-18**（沿用；TC-3、TC-4）
  1. `renderMorning` 在回傳前先沖掉 passive effect（例如 `await act(async () => {})`），確保 `useSelectionTarget` 的 `useEffect` 已完成 `document` 事件訂閱，測試才送出 `pointerdown`、`pointerup`、`selectionchange`。
  2. `TC-3`、`TC-4`（以及同組使用去抖等待的 `AC-T27-18` 測試）改用 `vi.useFakeTimers()` 搭配 `vi.advanceTimersByTimeAsync(...)`（或在 `afterEach` 確實呼叫 `vi.useRealTimers()` 避免污染其他測試），移除依賴牆鐘 650 ms 的脆弱餘裕；不得放寬或刪減任何 `expect` 斷言，也不得改動測試名稱中的 `(AC-T27-18)`、`(TC-3)`、`(TC-4)` 標記。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-3 | AC-T27-18 | 反白去抖、按住指標不查、不查連結／語塊／空白、舊請求晚到不顯示 | 在 `renderMorning` 完成 effect 訂閱後以 fake timers 推進去抖時間，執行既有 4 條 TC-3 斷言 | 既有斷言全數通過，連續重跑穩定無隨機失敗 |
| TC-4 | AC-T27-18 | 依指標類型（touch／mouse）決定 bar 或 card-below | 在 `renderMorning` 完成 effect 訂閱後送出 `selectionchange` 與 `pointerup` 並以 fake timers 推進去抖時間 | `touch` 穩定得到 `bar`，`mouse` 穩定得到 `card-below`，連續重跑無競態 |
## 檔案範圍
### 要做
- `apps/web/src/features/morning/collect-t027b.test.tsx`（修改：只修正 `renderMorning` 的 effect 同步與 `AC-T27-18` 測試計時器；不放寬斷言、不改測試名稱標記）
- `docs/reports/T-027b-fix1.md`（新增：本輪報告，含「權限被拒」一節）
### 其他角色（Claude Code 不改）
- `apps/web/src/features/morning/` 下所有產品程式（不改）
## 限制
- 不能碰：任何產品程式、任何 `*.qa.test.ts`、其他測試檔；總變更行數不超過 60 行（測試檔內）。
- 不得刪除或放寬斷言，不得 `test.skip`／`test.fixme`／`test.only`；不加依賴。
- 除「要做」以外的檔案一律不改；需要動其他檔案就停下，寫進報告。
## 驗證方式
`pnpm check` 跑到通過；push 前以 `pnpm --filter @english-coach/web test -- collect-t027b.test.tsx` 連續重跑確認穩定，再跑 `node tooling/report-lint.mjs docs/reports/T-027b-fix1.md`。報告不貼輸出、不手打數字；結果以 PR 觸發的 CI run 為準。
## 結束時
1. 在 `task/T-027b` 上 commit 並 push，不得動 main。
2. 報告寫到 `docs/reports/T-027b-fix1.md`：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
