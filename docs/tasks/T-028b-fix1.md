# T-028b-fix1：按「手動 +1」不收收錄卡；「這句計滿」2 秒內主按鈕與手動 +1 改作用在下一句（QA-61 D-1、D-2）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-028b。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-028b-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T28-16) (TC-10) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-12）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，≤60 行小修正單）｜交棒模式 C｜類型：前端修正（修正輪）｜修正輪次：第 1 輪（QA-61 退件 D-1 中、D-2 低～中；`task/T-028b` head `881dd1f`）｜原任務單 `docs/tasks/T-028b.md` v1.1 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，沿用 `AC-T28-16`、`TC-10` 與 `AC-T28-8`、`TC-2`，不新增編號。
## 分支
`task/T-028b`（沿用既有分支，從 head `881dd1f` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 照 run-task 第 2 步單獨執行 `git fetch origin`；再單獨執行 `git switch task/T-028b`；之後單獨執行 `git branch --show-current`，確認印出 `task/T-028b`。再單獨執行 `git log --oneline -3`：最新一筆應該是 `881dd1f` 或其後只屬於本單的 commit；不是就**停下**。
- 結束時只用 `git push -u origin task/T-028b`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。切換失敗或印出的不是 `task/T-028b`：**停下**，什麼都不改。
- 本任務單只在 main：先整份讀完，之後要重看就用 `git show origin/main:docs/tasks/T-028b-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- QA-61 驗收 `task/T-028b`（head `881dd1f`）：push run 48934752939 success；AC-T28-17（五種寬度 × 淺／深 × reduced-motion、axe）、AC-T28-25、26 與 `t028b`、`t026`、`t027b` e2e 全過。
- **D-1（中，AC-T28-16）**：收錄卡在畫面上時，真 Chrome（360 觸控、1280 滑鼠）按跟唸列的「手動 +1」，次數 +1，但收錄卡同時被收起，違反「按『手動 +1』不收」。根因：`MorningPage.tsx` 約第 170-172 行 `document` 的 `pointerdown` 監聽，只要按下位置不在收錄卡內就 `dismiss(false)`，沒有排除「手動 +1」。TC-10 只送 `click`、沒送 `pointerdown`，所以 CI 沒抓到。
- **D-2（低～中，AC-T28-8）**：「這句計滿」那約 2 秒內按「播放下一句」，播的是剛計滿那一句，且「手動 +1」也指向已滿那句而呈 `aria-disabled`。根因：`SayBar.tsx` 約第 126 行在 `view.phase !== 'idle'`（含 `completed`）時一律用 `view.active`。
## 目標
修好 D-1、D-2，讓按「手動 +1」不收收錄卡、計滿後 2 秒內主按鈕與「手動 +1」作用在下一個沒計滿的語塊；不改其他行為、AC、契約、架構與畫面文字。
## 介面
不新增、不修改任何型別、API、mock、fixture、契約或 migration；可在「手動 +1」按鈕加一個 `data-*` 屬性作標記，不改畫面文字與 aria 屬性。
## 驗收標準
- **AC-T28-16**（沿用；TC-10）收錄卡在畫面上時，在跟唸列（手機底部列、電腦 rail 跟唸卡）或 sheet 的「手動 +1」上按下指標（`pointerdown`）再點擊：次數照舊 +1，收錄卡仍留在畫面上。按「播放下一句」、sheet 的「播放整句」、rail 的播放鈕，收錄卡照舊自動收起、播放照常開始；點文章其他地方、✕、按 Esc 照舊收起。
- **AC-T28-8**（沿用；TC-2）跟唸列（非 sheet）在 `completed`（「這句計滿」，約 2 秒）期間：狀態列文字仍顯示剛計滿的語塊名與「跟唸完成 2／2」；主按鈕「播放下一句」與「手動 +1」改作用在 `currentChunk(view.counts, view.active)`（下一個沒計滿的語塊），「手動 +1」不是 `aria-disabled`，其 `aria-label` 對應這個語塊。約 2 秒後照舊換成下一句的待播；其他狀態（`loading`、`playing`、`listening`、`missed`）與 sheet 的行為不變；最後一個語塊計滿進入五句都滿時照舊。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-10 | AC-T28-16 | 收錄卡在畫面上時按「手動 +1」 | 既有 `(AC-T28-16) (TC-10)` 改為按「手動 +1」時先對按鈕（或其內部元素）送 `pointerdown` 再 `click`（或用 user-event）；另可同樣方式按「播放下一句」 | 次數 +1 且收錄卡仍在；按「播放下一句」後收錄卡收起、播放開始 |
| TC-2 | AC-T28-8 | 計滿後 2 秒內按「播放下一句」 | 讓目前句計滿（例如連按兩次「手動 +1」），在 2 秒內（不推進計時器）檢查「手動 +1」並按「播放下一句」 | 狀態列仍是剛計滿語塊「跟唸完成 2／2」；「手動 +1」非 `aria-disabled` 且 `aria-label` 指向下一句；播放的是下一句 |
## 檔案範圍
### 要做
- `apps/web/src/features/morning/MorningPage.tsx`（修改：外部點擊收起的判斷排除「手動 +1」，例如 `target` 的 `closest(...)` 命中「手動 +1」就不收）
- `apps/web/src/features/morning/SayBar.tsx`（修改：必要時在「手動 +1」按鈕加標記；`completed` 時按鈕作用的語塊改用 `currentChunk`，狀態列文字不變）
- `apps/web/src/features/morning/shadow-t028b.test.tsx`（修改：TC-10 補 `pointerdown`；新增一條 `(AC-T28-8) (TC-2)` 測試；不放寬、不刪既有斷言與測試名稱標記）
- `docs/reports/T-028b-fix1.md`（新增：本輪報告，含「權限被拒」一節）
### 其他角色（Claude Code 不改）
- `apps/web/src/features/morning/` 的 `*.qa.test.*`、既有 `MorningPage.test.tsx`（名稱與預期不改）
- `test/e2e/t028b.spec.ts`（不改）
## 限制
- 總變更行數（產品程式＋測試）以 60 行為目標；不能碰：任何 `*.qa.test.ts`、`*.qa.test.tsx`、`docs/qa/`、`test/e2e/**`、`apps/web/src/audio/**`、`docs/design/**`。
- 不得刪除或放寬斷言，不得 `test.skip`／`test.fixme`／`test.only`；不加依賴；不新增畫面文字。
- QA-61 觀察 O-1（「沒有聽到聲音。」文案）、O-2（短暫「語音載入中…」）、O-3（sheet 待播狀態列文字）不在本單處理。
- 除「要做」以外的檔案一律不改；需要動其他檔案就停下，寫進報告。
## 驗證方式
`pnpm check` 跑到通過；push 前跑 `pnpm --filter @english-coach/web test -- shadow-t028b.test.tsx`，再跑 `node tooling/report-lint.mjs docs/reports/T-028b-fix1.md`。報告不貼輸出、不手打數字；結果以 PR 觸發的 CI run 為準。
## 結束時
1. 在 `task/T-028b` 上 commit 並 push，不得動 main。
2. 報告寫到 `docs/reports/T-028b-fix1.md`：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
