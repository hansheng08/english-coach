# T-042a-fix1：e2e 前置條件修正（`t042a.spec.ts` TC-4 的 `events` 補上 `evening.rewrite_shadow.completed`；只改測試）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-042a。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-042a-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T47-1) (TC-1) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-18）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，小修正單）｜交棒模式 C｜類型：E2E 測試修正（修正輪；只改一行測試前置條件，產品程式不改）｜修正輪次：第 1 輪（PR #349 CI 紅燈：測試缺陷；`task/T-042a` head `7a25ea0`）｜原任務單 `docs/tasks/T-042a.md` 的 AC 與 TC 照舊有效；本單不改 AC、契約或架構，不新增 AC。
## 分支
`task/T-042a`（沿用既有分支，從目前 head `7a25ea0` 繼續；若其後只有本單的 commit 也照樣繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 單獨執行 `git fetch origin`、`git switch task/T-042a`、`git branch --show-current`（須印 `task/T-042a`）、`git log --oneline -3`（最新一筆須為 `7a25ea0` 或其後只屬於本單的 commit；不是就**停下**）。結束時只用 `git push -u origin task/T-042a`。不 merge、不 rebase、不 force push。
- 本任務單只在 main：要重看就用 `git show origin/main:docs/tasks/T-042a-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- PR #349（`[G3] T-042a`，`task/T-042a`，head `7a25ea0`）的 PR CI run 50195082310 紅燈：e2e 只有 1 條失敗，`test/e2e/t042a.spec.ts:141` 的 `(AC-T42-4) (TC-4)`，找不到名為「開始跟讀」的連結。
- QA 判斷是測試前置條件寫錯，不是產品缺陷：依 `screens/home.md` §2.1／§4，晚上第 1 步是「開始錄音」、第 2 步是「看診斷」、第 3 步才是「開始跟讀」。第 145 行 `const events = 'checkins=evening.opened,evening.first_answer.completed';` 少了 `evening.rewrite_shadow.completed`，焦點卡停在第 2 步，所以沒有「開始跟讀」。
- 同一次 CI 通過的 `test/e2e/t026.spec.ts` 有帶 `evening.rewrite_shadow.completed`。QA 實測補上後，`evfirst=diagnosed` 連到重答頁、`evfirst=failed` 連到 `/evening`，「跟讀改寫還沒開放。」已移除。
## 目標
在 `test/e2e/t042a.spec.ts` TC-4 第 145 行的 `events` 尾端補上 `,evening.rewrite_shadow.completed`，讓焦點卡到第 3 步並顯示「開始跟讀」，PR CI 的 e2e 與 taskcheck 轉綠，其他測試不變。
## 介面
不新增、不修改任何型別、API、畫面、mock 或契約。
## 驗收標準
- **AC-T42-4**（沿用，文字不改）首頁：首答已診斷時「開始跟讀」連到重答頁；首答失敗時連到 `/evening`。本單只補 TC-4 的前置 checkin，斷言不變。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-4 | AC-T42-4 | 沿用：首答已診斷與首答失敗時，首頁「開始跟讀」的連結目標 | 只把第 145 行的 `events` 改成 `checkins=evening.opened,evening.first_answer.completed,evening.rewrite_shadow.completed`；其餘斷言不變 | TC-4 通過，頁面出現「開始跟讀」連結 |
## 檔案範圍
### 要做
- `test/e2e/t042a.spec.ts`（修改：只改 TC-4 第 145 行的 `events`）
- `docs/reports/T-042a-fix1.md`（新增：簡短修正報告）
### 不做
- 產品程式、AC、契約、任何 `*.qa.test.*`（含 `HomePage-t026-ac.qa.test.tsx`）、其他 E2E 檔、`docs/tasks/`、`docs/TASKS.md`。
## 限制
- 除第 145 行的 `events` 外，不得刪除或放寬任何斷言，不得 `test.skip`、`test.fixme`、`test.only`，不得加大逾時。
- 若修改後仍失敗，且原因在產品程式或畫面，就停下，在報告寫明，不改產品程式。
- 不加依賴。
## 驗證方式
- `pnpm check` 跑到通過；本機 `pnpm e2e test/e2e/t042a.spec.ts --reporter=list` 跑到通過。
- 完成以 PR 觸發的 CI 為準：e2e 與 taskcheck 綠，其他測試不變。報告不貼測試輸出。
## 結束時
1. 在 `task/T-042a` commit 並 `git push -u origin task/T-042a`；不得動 `main`、不得開 PR。
2. 報告放 `docs/reports/T-042a-fix1.md`：完成摘要、設計決定、變更檔案、未完成事項、需要人類決定的問題、權限被拒。
