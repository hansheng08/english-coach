# T-044a-fix1：首頁統計兩格同時載入失敗的失敗列在手機與平板跨滿兩欄；失敗後才斷線時第二句即時更新（QA D-1、O-1）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-044a。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-044a-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T44-8) (TC-12) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-13）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，≤60 行小修正單）｜交棒模式 C｜類型：前端修正（修正輪）｜修正輪次：第 1 輪（QA 退件 D-1 中；O-1 低；`task/T-044a` head `0040566`）｜原任務單 `docs/tasks/T-044a.md` v1.1 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，沿用 `AC-T44-8`、`AC-T44-16`、`TC-12`、`TC-28`，不新增編號。
## 分支
`task/T-044a`（沿用既有分支，從 head `0040566` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 照 run-task 第 2 步單獨執行 `git fetch origin`；再單獨執行 `git switch task/T-044a`；之後單獨執行 `git branch --show-current`，確認印出 `task/T-044a`。再單獨執行 `git log --oneline -3`：最新一筆應該是 `0040566` 或其後只屬於本單的 commit；不是就**停下**。
- 結束時只用 `git push -u origin task/T-044a`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。切換失敗或印出的不是 `task/T-044a`：**停下**，什麼都不改。
- 本任務單只在 main：先整份讀完，之後要重看就用 `git show origin/main:docs/tasks/T-044a-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- QA 驗收 `task/T-044a`（head `0040566`）：本機檢查、vitest、`t044a.spec.ts`、28 個判定案例與成功畫面的 axe 皆過；退件缺陷為 D-1，另有觀察 O-1。
- **D-1（中，AC-T44-8）**：寬度小於 900px（360、412、768）時，`listCheckinsBetween` 與 `countCardsByState` 同時失敗，`.loaderr` 被放進 `.rail` 兩欄 grid 的第一欄，只占半格（360 寬 158／328px、412 寬 184／380px、768 寬 362／736px），右半邊空白、文案被擠成多行；規格（`home.md` §6）是兩格合成一行、寬度等於整個統計區塊。≥900px 的 rail 本來是單欄，正常。
- 根因：`StatsRail.tsx` 兩個都失敗的分支仍沿用 `.rail`（`StatsRail.module.css` 的 `grid-template-columns: repeat(2, minmax(0, 1fr))`），`LoadError` 沒有跨兩欄；`StatsRail.test.tsx` TC-12 在 jsdom 量不到版面，E2E 只測成功狀態。
- **O-1（低，AC-T44-16）**：失敗列出現後才斷線，第二句仍是「今天的練習照常可以做。」，要再按「↻ 重新載入」才換；原因是 `StatsRail.tsx` 只在 render 時讀 `window.navigator.onLine`（共 3 處），沒有隨 `online`、`offline` 事件更新。
## 目標
修 D-1：<900px 兩個來源都失敗時，失敗列跨滿統計區塊整列寬度（單欄）。順手修 O-1：失敗列顯示中，網路狀態變化時第二句即時換成「連上網路後再按「重新載入」。」（反之亦然）。不改畫面文字、AC、契約與架構；成功、載入中、只失敗一半的畫面與 ≥900px 版面不變。
## 介面
不新增、不修改任何型別、API、契約或 migration。mock 只新增 mock 專用查詢參數 `?stats=failed`（照 `noon`、`resume` 變體參數的寫法）：`listCheckinsBetween` 與 `countCardsByState` 都回 `db_failed`；其他方法與沒有此參數時的行為不變。`StatsRail` 的網路狀態可用 `useSyncExternalStore` 訂閱 `online`、`offline`，實作方式由你決定。
## 驗收標準
- **AC-T44-8**（沿用；TC-12）兩個來源都失敗（有網路）：360×640、412×915、768×1024 的 `.loaderr` 寬度等於統計區塊寬度（差 ≤1px），無水平捲軸；1280、1440 不變。
- **AC-T44-16**（沿用；TC-28）失敗列顯示後，`offline` 事件使第二句變成「連上網路後再按「重新載入」。」、不含「今天的練習照常可以做。」；`online` 事件再換回；只失敗一半的那一格同樣即時更新；既有測試名稱與預期都不改。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-12 | AC-T44-8 | E2E：兩格同時失敗的版面 | `test/e2e/t044a.spec.ts` 新增測試，名稱含 `(AC-T44-8) (TC-12)`；開 `/?checkins=morning.opened&stats=failed`；360、412、768 寬；用 `boundingBox` 比較 `.loaderr` 與統計區塊 | 寬度相等（差 ≤1px）、無水平捲軸 |
| TC-28 | AC-T44-16 | 單元：失敗後才斷線 | `StatsRail.test.tsx` 新增 it，名稱含 `(AC-T44-16) (TC-28)`：兩個來源都失敗且有網路；把 `onLine` 改成 false 並送 `offline` 事件；再改回送 `online` | 第二句即時換成斷線句，再換回；不按「重新載入」 |
## 檔案範圍
### 要做
- `apps/web/src/features/home/StatsRail.tsx`（修改：兩個都失敗的分支套單欄 class；網路狀態訂閱事件）
- `apps/web/src/features/home/StatsRail.module.css`（修改：<900px 的單欄 class）
- `apps/web/src/features/home/StatsRail.test.tsx`（修改：只新增 TC-28 的 it）
- `apps/web/src/api/mock/index.ts`（修改：只加 `?stats=failed`）
- `apps/web/src/api/mock/mock.test.ts`（修改：只新增一條對應的 it）
- `test/e2e/t044a.spec.ts`（修改：只新增 TC-12 的上述測試，既有測試不動）
- `docs/reports/T-044a-fix1.md`（新增：本輪報告，含「權限被拒」一節）
### 其他角色（Claude Code 不改）
- 任何 `*.qa.test.ts`、`*.qa.test.tsx`
## 限制
- 總變更行數（產品程式＋測試）以 60 行為目標；不能碰：任何 `*.qa.test.*`、`docs/qa/`、其他 `test/e2e/**` 檔、`docs/design/**`、`HomePage.*`、`ui/LoadState.*`。
- 不得刪除或放寬斷言，不得 `test.skip`／`test.fixme`／`test.only`；不加依賴；不新增畫面文字；不新增 AC／TC 編號。除「要做」以外的檔案一律不改；需要動其他檔案就停下，寫進報告。
## 驗證方式
push 前跑 `pnpm check`，並以 mock 建置＋preview 跑 `pnpm exec playwright test test/e2e/t044a.spec.ts`；再跑 `node tooling/report-lint.mjs docs/reports/T-044a-fix1.md`。報告不貼輸出、不手打數字；結果以 PR 觸發的 CI run 為準。
## 結束時
1. 在 `task/T-044a` 上 commit 並 push，不得動 main。
2. 報告寫到 `docs/reports/T-044a-fix1.md`：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
