# T-028c-fix1：收錄卡隨跟唸列實際高度抬高，不蓋住「語音沒有載入」「麥克風沒開」的跟唸列（QA D-1）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-028c。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-028c-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T28-23) (TC-5) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-13）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，≤60 行小修正單）｜交棒模式 C｜類型：前端修正（修正輪）｜修正輪次：第 1 輪（QA 退件 D-1 中；`task/T-028c` head `a0039f4`）｜原任務單 `docs/tasks/T-028c.md` v1.1 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，沿用 `AC-T28-22`、`AC-T28-23`、`TC-5`，不新增編號。
## 分支
`task/T-028c`（沿用既有分支，從 head `a0039f4` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 照 run-task 第 2 步單獨執行 `git fetch origin`；再單獨執行 `git switch task/T-028c`；之後單獨執行 `git branch --show-current`，確認印出 `task/T-028c`。再單獨執行 `git log --oneline -3`：最新一筆應該是 `a0039f4` 或其後只屬於本單的 commit；不是就**停下**。
- 結束時只用 `git push -u origin task/T-028c`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。切換失敗或印出的不是 `task/T-028c`：**停下**，什麼都不改。
- 本任務單只在 main：先整份讀完，之後要重看就用 `git show origin/main:docs/tasks/T-028c-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- QA 驗收 `task/T-028c`（head `a0039f4`）：本機檢查、vitest、`t028c.spec.ts`、`t028b.spec.ts`、100 組 axe 與 T-028b 回歸皆過；唯一退件缺陷是 D-1。
- **D-1（中，AC-T28-22、AC-T28-23）**：觸控寬度（360、412、768）語音失敗（額度用完）後，反白詞彙按「＋ 收錄」開收錄卡，收錄卡蓋住變高的跟唸列：360 寬重疊 84px、412 寬 65px、768 寬 45px，「這句的語音沒有載入。」與完整原因句被蓋住，只剩「到設定」；麥克風被拒時三種寬度都重疊 22px。電腦寬度（≥900px，收錄卡在右欄）正常；待播列約 173px 高，沒有重疊。
- 根因：`Morning.module.css` 的 `.layout[data-lifted='true'] [data-placement='bar']` 的 `bottom` 是固定的 `calc(var(--space-tap-min) * 3 + var(--space-8))`（約 176px，對應待播列高度）；本單新增的 `data-say-tall`（`MorningPage.tsx` 的 `sayTall`）只加大文章底部留白，沒有同步抬高收錄卡。各寬度的重疊量不同（原因句換行數不同），所以不能只靠一個固定加值。
- 規格（`morning.md` 增補 §3）：收錄卡浮在跟唸列上方，不遮住跟唸列。
## 目標
只修 D-1：收錄卡的抬高量隨跟唸列實際高度（或 `data-say-tall`）調整，360、412、768 在語音失敗與麥克風被拒時收錄卡底緣都不低於跟唸列頂端；待播狀態與電腦寬度的位置不變。不改畫面文字、AC、契約與架構。
## 介面
不新增、不修改任何型別、API、mock、fixture、契約或 migration。實作方式由你決定（例如量測跟唸列高度後寫成 `.layout` 的 CSS 自訂屬性，沒量到時用現有固定值；或依 `data-say-tall` 分段），但不得在畫面上加新文字。
## 驗收標準
- **AC-T28-22**（沿用；TC-5）語音失敗時跟唸列變高，收錄卡開著：觸控 360×780、412×915、768×1024，收錄卡底緣的 y 不大於跟唸列頂端的 y（不重疊），完整原因句與「到設定」「↻ 再試一次」「手動 +1」都不被收錄卡蓋住；其他原因句（「發生未預期的錯誤。」、斷線）同樣不重疊。
- **AC-T28-23**（沿用；TC-5）麥克風被拒、收錄卡開著：同上三種寬度不重疊；待播狀態與 ≥900px 電腦寬度的收錄卡位置與修正前相同；360 寬無水平捲軸、連結與按鈕 ≥48px、axe 0 個 serious／critical 的既有斷言不變；既有 T-028c 測試與 T-028b 的既有測試，名稱與預期都不改。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-5 | AC-T28-22、AC-T28-23 | E2E：失敗或被拒狀態加收錄卡 | `test/e2e/t028c.spec.ts` 新增測試，名稱含 `(AC-T28-22) (AC-T28-23) (TC-5)`：mock 讓語音失敗（額度用完）與麥克風被拒各一次；360、412、768 寬；反白詞彙並按「＋ 收錄」；用 `boundingBox` 比較收錄卡與跟唸列 | 收錄卡底緣 ≤ 跟唸列頂端；失敗原因句可見；待播狀態的收錄卡位置不變 |
## 檔案範圍
### 要做
- `apps/web/src/features/morning/Morning.module.css`（修改：收錄卡抬高量改為隨跟唸列高度）
- `apps/web/src/features/morning/MorningPage.tsx`（修改：只在量測跟唸列高度或傳 `data-say-tall` 值需要接線時）
- `apps/web/src/features/morning/SayBar.tsx`（修改：只在需要 ref 或標記時）
- `test/e2e/t028c.spec.ts`（修改：只新增 TC-5 的上述測試，既有測試不動）
- `docs/reports/T-028c-fix1.md`（新增：本輪報告，含「權限被拒」一節）
### 其他角色（Claude Code 不改）
- 任何 `*.qa.test.ts`、`*.qa.test.tsx`
## 限制
- 總變更行數（產品程式＋測試）以 60 行為目標；不能碰：任何 `*.qa.test.*`、`docs/qa/`、其他 `test/e2e/**` 檔、`docs/design/**`。
- 不得刪除或放寬斷言，不得 `test.skip`／`test.fixme`／`test.only`；不加依賴；不新增畫面文字；不新增 AC／TC 編號（避免 `ac-coverage` 報 `CV-MISSING`）。
- QA 低嚴重度觀察 O-1～O-4 不在本單處理。除「要做」以外的檔案一律不改；需要動其他檔案就停下，寫進報告。
## 驗證方式
push 前跑 `pnpm check`，並以 mock 建置＋preview 跑 `pnpm exec playwright test test/e2e/t028c.spec.ts`；再跑 `node tooling/report-lint.mjs docs/reports/T-028c-fix1.md`。報告不貼輸出、不手打數字；結果以 PR 觸發的 CI run 為準。
## 結束時
1. 在 `task/T-028c` 上 commit 並 push，不得動 main。
2. 報告寫到 `docs/reports/T-028c-fix1.md`：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
