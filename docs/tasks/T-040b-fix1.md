# T-040b-fix1：e2e 期望值修正（`t040b.spec.ts` TC-11 刪掉手機寬度不會出現的「新卡 12」斷言；只改測試）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-040b。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-040b-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T47-1) (TC-1) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-17）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，小修正單）｜交棒模式 C｜類型：E2E 測試修正（修正輪；只刪一行測試斷言，產品程式不改）｜修正輪次：第 1 輪（PR #346 CI 紅燈：測試缺陷；`task/T-040b` head `f042e03`）｜原任務單 `docs/tasks/T-040b.md` 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，不新增 AC。
## 分支
`task/T-040b`（沿用既有分支，從目前 head `f042e03` 繼續；若其後只有本單的 commit 也照樣繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 單獨執行 `git fetch origin`、`git switch task/T-040b`、`git branch --show-current`（須印 `task/T-040b`）、`git log --oneline -3`（最新一筆須為 `f042e03` 或其後只屬於本單的 commit；不是就**停下**）。結束時只用 `git push -u origin task/T-040b`。不 merge、不 rebase、不 force push。
- 本任務單只在 main：要重看就用 `git show origin/main:docs/tasks/T-040b-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- PR #346（`task/T-040b`，head `f042e03`）的 PR CI run 49943829064 紅燈：e2e 375 條中 1 條失敗，`test/e2e/t040b.spec.ts:158` 的 `(AC-T40-13) (TC-11)`；第 172 行等 `getByText('新卡 12')` 逾時。
- QA 判斷是測試期望值錯，不是產品缺陷：`docs/design/screens/noon.md` §1 寫 rail 只有電腦版有，手機複習頁沒有 rail；§2 寫組成清單只在當天少於 25 張時出現在提示裡。這條測試在手機寬度（412）跑，當天 27 張卡，所以「新卡 12」本來就不該出現。
- QA 只刪第 172 行後以 `--repeat-each=5 --retries=0` 跑，5 次都通過。產品排序正確：總數 27，第 16、17 張就是晚上勾選的兩個語塊。
## 目標
在 `test/e2e/t040b.spec.ts` 只刪第 172 行的 `getByText('新卡 12')` 斷言，讓 PR CI 的 e2e 與 taskcheck 轉綠，其他測試不變。
## 介面
不新增、不修改任何型別、API、畫面、mock 或契約。
## 驗收標準
- **AC-T40-13**（沿用，文字不改）E2E：診斷頁勾選後確認，隔天中午新卡優先出現該語塊。本單只刪 TC-11 裡手機寬度不會出現的「新卡 12」斷言；總數 27 與第 16、17 張的檢查保留。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-11 | AC-T40-13 | 沿用：晚上勾選兩個語塊，隔天中午新卡排在前面 | 只刪第 172 行 `await expect(page.getByText('新卡 12')).toBeVisible();`；標題總數 `中午｜複習 1／27` 與第 16、17 張的斷言不變 | TC-11 通過，不逾時 |
## 檔案範圍
### 要做
- `test/e2e/t040b.spec.ts`（修改：只刪第 172 行）
- `docs/reports/T-040b-fix1.md`（新增：簡短修正報告）
### 不做
- 產品程式、AC、契約、任何 `*.qa.test.*`、其他 E2E 檔、`docs/tasks/`、`docs/TASKS.md`。
## 限制
- 除刪除第 172 行外，不得刪除或放寬任何斷言，不得 `test.skip`、`test.fixme`、`test.only`，不得加大逾時。
- 若刪除後仍失敗，且原因在產品程式或畫面，就停下，在報告寫明，不改產品程式。
- 不加依賴。
## 驗證方式
- `pnpm check` 跑到通過；本機 `pnpm e2e test/e2e/t040b.spec.ts --reporter=list` 跑到通過。
- 完成以 PR 觸發的 CI 為準：e2e 與 taskcheck 綠，其他測試不變。報告不貼測試輸出。
## 結束時
1. 在 `task/T-040b` commit 並 `git push -u origin task/T-040b`；不得動 `main`、不得開 PR。
2. 報告放 `docs/reports/T-040b-fix1.md`：完成摘要、設計決定、變更檔案、未完成事項、需要人類決定的問題、權限被拒。
