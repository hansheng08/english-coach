# T-043b-fix1：PR #360 e2e 紅燈（t043.spec.ts TC-11 共用同一頁測兩情境，IndexedDB 殘留錄音導致第二段逾時；只改測試）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-043b。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-043b-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T43-10) (TC-11) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-19）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，小修正單）｜交棒模式 C｜類型：E2E 測試修正（修正輪；PR CI e2e 紅燈）｜修正輪次：第 1 輪（[G3] PR #360 已開，`task/T-043b` head `0bd6b99`）｜原任務單 `docs/tasks/T-043b.md` 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，不新增 AC，不改產品程式。
## 分支
`task/T-043b`（沿用既有分支，從目前 head `0bd6b99` 繼續；若其後只有本單的 commit 也照樣繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 單獨執行 `git fetch origin`、`git switch task/T-043b`、`git branch --show-current`（須印 `task/T-043b`）、`git log --oneline -3`（最新一筆須為 `0bd6b99` 或其後只屬於本單的 commit；不是就**停下**）。結束時只用 `git push -u origin task/T-043b`。不 merge、不 rebase、不 force push。
- 本任務單只在 main：要重看就用 `git show origin/main:docs/tasks/T-043b-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- [G3] PR #360（head `0bd6b99`）PR CI run 50457020953：`e2e` 455 passed／1 failed，`taskcheck` 的 ac-coverage 連帶 CV-FAILED（AC-T43-10、TC-11 有失敗的測試）。
- 唯一失敗：`test/e2e/t043.spec.ts:122`「`(AC-T43-10) (TC-11) not_configured and paid_not_allowed link to /settings#providers and /settings#paid`」在第 130 行 `recordAndSend(page)`（第 33 行等「開始錄音」按鈕）逾時 30 秒。
- 根因（非產品缺陷、非偶發）：該測試在同一個 `page`（同一個 browser context）先測 `/evening?evsubmit=not-configured` 並執行 `recordAndSend(page)`，失敗後依規格將待送錄音留在 IndexedDB（`english-coach-recordings` / `pending`）；接著直接 `page.goto('/evening?evsubmit=paid-not-allowed')` 未清 IndexedDB，`EveningSession.ts` 掛載時偵測到該筆未送錄音即直接還原錯誤卡（不再顯示「開始錄音」按鈕），導致第二段 `recordAndSend(page)` 必逾時。
## 目標
只修改 `test/e2e/t043.spec.ts`，讓 TC-11 的 `not_configured` 與 `paid_not_allowed` 兩個情境各自在乾淨的 browser context 執行，使 PR #360 的 e2e 與 ac-coverage 全綠。產品程式、畫面與行為都不變。
## 介面
不新增、不修改任何型別、API、路由、mock 或契約。
## 驗收標準
- **AC-T43-10**（沿用，文字不改）「到設定」依 kind 連 `/settings#providers` 或 `/settings#paid`；首頁那一步顯示「待重送」，點了回到同一張錯誤卡。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-11 | AC-T43-10 | 到設定（隔離情境） | 兩條獨立測試分別開 `/evening?evsubmit=not-configured` 與 `/evening?evsubmit=paid-not-allowed`，各別錄音送出 | 前者「到設定改用其他供應商」連 `/settings#providers` 且無「重送」；後者「到設定」連 `/settings#paid` 且「回今天」連 `/` |
## 檔案範圍
### 要做
- `test/e2e/t043.spec.ts`（修改：將第 122 行的測試拆成兩條獨立 `test(...)`，各用乾淨的 `page` 分別驗證 `not_configured` 與 `paid_not_allowed`，兩條測試名稱皆保留 `(AC-T43-10) (TC-11)`，原有四個斷言全數保留不動）
- `docs/reports/T-043b-fix1.md`（新增：簡短修正報告）
### 不做
- 任何產品程式（`apps/**`、`packages/**`、`supabase/**`）、任何 `*.qa.test.*`、`docs/qa/**`、其他測試檔、AC、契約、架構、`docs/tasks/`、`docs/TASKS.md`。
## 限制
- 不得刪除 `(AC-T43-10) (TC-11)` 標記，不得刪除或放寬 T-043b 既有斷言；不得 `test.skip`、`test.fixme`、`test.only`，不得加大逾時。
- 不加依賴。
## 驗證方式
- `pnpm check` 跑到通過；本機 `pnpm e2e test/e2e/t043.spec.ts --reporter=list` 跑到通過（跑不了就寫進報告）。
- 完成以 PR 觸發的 CI 為準：`e2e`、`taskcheck`（scope-check、ac-coverage）、`ci-ok` 全綠。報告不貼測試輸出。
## 結束時
1. 在 `task/T-043b` commit 並 `git push -u origin task/T-043b`；不得動 `main`、不得開 PR。
2. 報告放 `docs/reports/T-043b-fix1.md`：完成摘要、設計決定、變更檔案、未完成事項、需要人類決定的問題、權限被拒。
