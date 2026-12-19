# T-043b-fix2：PR #360 e2e 紅燈（t043.spec.ts TC-11 paid_not_allowed 的「回今天」選擇器同時符合頁首「返回今天」；只改測試）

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
- 撰寫者：幕僚長｜版本：v1.0（2026-12-19）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，小修正單）｜交棒模式 C｜類型：E2E 測試修正（修正輪；PR CI e2e 紅燈）｜修正輪次：第 2 輪（[G3] PR #360 已開，`task/T-043b` head `416a7d3`）｜原任務單 `docs/tasks/T-043b.md` 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，不新增 AC，不改產品程式。
## 分支
`task/T-043b`（沿用既有分支，從目前 head `416a7d3` 繼續；若其後只有本單的 commit 也照樣繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 單獨執行 `git fetch origin`、`git switch task/T-043b`、`git branch --show-current`（須印 `task/T-043b`）、`git log --oneline -3`（最新一筆須為 `416a7d3` 或其後只屬於本單的 commit；不是就**停下**）。結束時只用 `git push -u origin task/T-043b`。不 merge、不 rebase、不 force push。
- 本任務單只在 main：要重看就用 `git show origin/main:docs/tasks/T-043b-fix2.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- [G3] PR #360 在 T-043b-fix1 之後 head `416a7d3`，PR CI run 50460852341：`e2e` 456 passed／1 failed；`ci-guard`、`check`、`db`、`bundle` 皆 success。
- 唯一失敗：`test/e2e/t043.spec.ts:130`「`(AC-T43-10) (TC-11) paid_not_allowed links to /settings#paid and 回今天 to /`」第 135 行 `await expect(page.getByRole('link', { name: '回今天' })).toHaveAttribute('href', '/')` 報 strict mode violation：`getByRole('link', { name: '回今天' })` 符合 2 個元素。
- 根因（測試選擇器問題、非產品缺陷）：Playwright 的 `name` 預設是子字串比對，晚上頁頁首的返回連結 `aria-label="返回今天"`（`<a href="/">`）也含有「回今天」，所以同時符合頁首連結與錯誤卡的「回今天」連結（`<a href="/">回今天</a>`）。兩個連結都連 `/`，產品行為正確。T-043b-fix1 拆開情境後，測試才走到這一行而暴露。
## 目標
只修改 `test/e2e/t043.spec.ts` 第 135 行，讓「回今天」選擇器只符合錯誤卡上的「回今天」連結，使 PR #360 的 e2e 與 ac-coverage 全綠。產品程式、畫面與行為都不變。
## 介面
不新增、不修改任何型別、API、路由、mock 或契約。
## 驗收標準
- **AC-T43-10**（沿用，文字不改）「到設定」依 kind 連 `/settings#providers` 或 `/settings#paid`；首頁那一步顯示「待重送」，點了回到同一張錯誤卡。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-11 | AC-T43-10 | 到設定（paid_not_allowed） | 開 `/evening?evsubmit=paid-not-allowed`，錄音送出 | 「到設定」連 `/settings#paid`；錯誤卡「回今天」連 `/` |
## 檔案範圍
### 要做
- `test/e2e/t043.spec.ts`（修改：第 135 行改成 `page.getByRole('link', { name: '回今天', exact: true })`，仍斷言 `href` 為 `/`；測試名稱、`(AC-T43-10) (TC-11)` 標記與其他斷言不動）
- `docs/reports/T-043b-fix2.md`（新增：簡短修正報告）
### 不做
- 任何產品程式（`apps/**`、`packages/**`、`supabase/**`）、任何 `*.qa.test.*`、`docs/qa/**`、其他測試檔、AC、契約、架構、`docs/tasks/`、`docs/TASKS.md`。
## 限制
- 不得刪除 `(AC-T43-10) (TC-11)` 標記，不得刪除或放寬 T-043b 既有斷言（`href` 仍須斷言為 `/`）；不得 `test.skip`、`test.fixme`、`test.only`，不得加大逾時。
- 同檔其他 `getByRole` 若也有同樣的子字串問題，只記進報告，不自行擴大修改。
- 不加依賴。
## 驗證方式
- `pnpm check` 跑到通過；本機 `pnpm e2e test/e2e/t043.spec.ts --reporter=list` 跑到通過（跑不了就寫進報告）。
- 完成以 PR 觸發的 CI 為準：`e2e`、`taskcheck`（scope-check、ac-coverage）、`ci-ok` 全綠。報告不貼測試輸出。
## 結束時
1. 在 `task/T-043b` commit 並 `git push -u origin task/T-043b`；不得動 `main`、不得開 PR。
2. 報告放 `docs/reports/T-043b-fix2.md`：完成摘要、設計決定、變更檔案、未完成事項、需要人類決定的問題、權限被拒。