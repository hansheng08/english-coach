# T-037b-fix1：把 origin/main 併進 `task/T-037b`，四個 API 檔同時保留兩邊新增的方法

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-037b。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-037b:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T37-35) (TC-20) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：TechLead｜版本：v1.0（2026-12-05）｜憲章 v7 §13（規格式修正單）、§14；O-034｜交棒模式 C｜類型：library（修正輪；解衝突，不改邏輯）｜修正輪次：第 1 輪（#244 head `3d8c3a5` 在 #240 合併後與 main 衝突）
- 原任務單：`docs/tasks/T-037b.md` v1.1 的 AC-T37-21～34、TC-1～19 照舊有效（ac-coverage 兩張單一起檢查，既有測試名稱裡的編號不得刪改）。本單 AC 從 AC-T37-35、TC 從 TC-20 接著編。
- 派工的任務編號是 `T-037b-fix1`。從現有 `task/T-037b` head `3d8c3a5` 繼續，不重建分支、不重做已完成的工作、不改寫或 rebase QA commit。預估 20 回合、40 回合停。
- **派工前條件（未滿足不派工）**：本單所在的文件 PR 已合併進 main；`task/T-037b` 目前 head 為 `3d8c3a5` 或其後只屬於本單的合併提交。

## 合併 origin/main
是

## 分支
`task/T-037b`（沿用既有分支，從現在的 head `3d8c3a5` 或其後只屬於本單的合併提交繼續；不建立新分支、不從 main 重建）。
- workflow 把工作區放在 `task/T-037b` head。照 run-task 第 2 步單獨執行 `git fetch origin` 後，**再單獨執行 `git switch task/T-037b`**，之後單獨執行 `git branch --show-current`，確認印出 `task/T-037b`。再單獨執行 `git log --oneline -3`：派工當下最新一筆應是 `3d8c3a5`（`Merge branch 'main' into task/T-037b`）或本單的合併提交；不是就**停下**。
- 本單開啟「合併 origin/main」。workflow（`run-task-merge-main.sh`，O-034）在你開工前把當時的 origin/main 併進 `task/T-037b`，衝突留在 index。你**不得**執行任何 `git merge` 開頭的指令（含 `git merge --abort`、`git merge-base`），不得 rebase、cherry-pick、force push、amend，不得把 HEAD 重設回遠端舊尖端。用編輯解開下面四個檔的衝突，再以明確路徑 `git add`，然後 `git commit --no-edit` 或 `git commit -m` 完成這個合併提交。
- 結束時只用 `git push -u origin task/T-037b`。不得建立、commit 或 push `task/T-037b-fix1` 或任何其他分支。
- `git switch task/T-037b` 被擋或失敗、或之後印出的不是 `task/T-037b`：**停下**，什麼都不改、不 commit，在最後的回覆寫明原因後結束。
- 本任務單只在 main：先整份讀完，之後要重看就用 `git show origin/main:docs/tasks/T-037b-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。

## 背景（開始前先讀）
- QA 已在 `task/T-037b` head `3d8c3a5` 開 #244。之後 main 合併了 #240（T-026，merge `210c2f1`），#244 與 main 衝突。
- 讀過工作樹的合併結果（只診斷、未提交）：衝突檔恰好四個，都是兩邊各加了 `ApiClient` 方法。main／T-026 加了 `listCheckins`（mock 還有對應的打卡列）；`task/T-037b` 加了 `uploadEveningAudio`、`submitEveningAnswer`。其餘檔會由合併自動帶進，沒有衝突。
- 本單只解這四個檔的衝突：兩邊的新增都留下，不改邏輯、不重寫、不刪任一邊。然後跑任務單既有的完整驗證（`pnpm check`）。
- `docs/RUNBOOK.md` §3.1：你只能跑 `pnpm install --frozen-lockfile` 與 `pnpm check` 系列。

## 目標
把當時的 origin/main 併進 `task/T-037b`，四個衝突檔同時保有兩邊的方法，完整測試通過，本單變更所開 pull_request run 的 required `ci-ok` 為 success。

## 介面
不新增、不修改任何型別或方法簽名。四個衝突檔解完後，`ApiClient`（及 mock、supabase、`makeTestApiClient` 預設）同時具有 `listCheckins`、`uploadEveningAudio`、`submitEveningAnswer`，行為與合併前各自那一側相同。

## 驗收標準
- **AC-T37-35** 本單完成的合併提交恰有兩個 parent：其一為 `3d8c3a5`，另一為當時併入的 origin/main 尖端（至少含 `210c2f1`，PR #240）。不是 rebase、不是 force push、不是 amend。
- **AC-T37-36** 四個衝突檔都同時保留兩邊的新增：T-026 的 `listCheckins`（含 mock 既有打卡列寫法）與 T-037b 的 `uploadEveningAudio`、`submitEveningAnswer`。不改這些方法在合併前的邏輯與簽名。原任務單 AC-T37-21～34、TC-1～19 的既有案例名稱與斷言不改，且照樣通過。
- **AC-T37-37** 合併結果上 `pnpm check`（任務單既有驗證方式）通過。
- **AC-T37-38**（憲章 CI 全綠）含本單變更的 `task/T-037b` 所開 pull_request run：required `ci-ok` 為 success。
- **AC-T37-39** 本 run 對產品檔的手動修改只限「範圍：要做」列出的衝突檔與本單新增的測試案例、報告；main 帶進來且沒有衝突的檔不得再改內容。不得修改或刪除 QA commit，也不得改 QA 擁有的檔。

## 測試案例清單
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-20 | AC-T37-35 | 合併提交的 parents | 本單完成的那個合併提交 | 兩個 parent：`3d8c3a5` 與當時的 origin/main 尖端 |
| TC-21 | AC-T37-36 | 四檔同時有兩邊的方法 | 解衝突後的四個檔；既有 T-037b 案例 | 四檔都有 `listCheckins`、`uploadEveningAudio`、`submitEveningAnswer`；既有案例通過 |
| TC-22 | AC-T37-37 | 完整驗證 | `pnpm check` | 通過 |
| TC-23 | AC-T37-38 | PR 觸發的 CI | 含本單變更的 pull_request run | 該 run 的 required `ci-ok` 為 success |
| TC-24 | AC-T37-39 | 變更範圍 | 本 run 的提交（相對派工前 head，排除 main 引入且未改內容的檔） | 只改要做列出的檔；QA 檔與 QA commit 未改 |

## 測試的寫法
- 既有測試名稱一字不改，斷言不放寬。
- 為讓 ac-coverage 對到本單新編號：只在 `apps/web/src/api/evening-client.test.ts` 新增案例，名稱帶 `(AC-T37-35) (TC-20) (AC-T37-36) (TC-21) (AC-T37-37) (TC-22) (AC-T37-38) (TC-23) (AC-T37-39) (TC-24)`，斷言客戶端同時具有上述三個方法。AC-T37-35、AC-T37-37～39 仍以合併提交的 parents、`pnpm check` 與 PR 的 `ci-ok` 為準。
- 不寫固定等待。不提交 `.only`／`.skip`。

## TechLead 決定
1. 四個衝突檔的解法是兩邊的新增都留下，不選邊、不重寫、不改邏輯。T-026 側要留下的是 `listCheckins`（及 mock 裡對應的打卡列）；T-037b 側要留下的是 `uploadEveningAudio` 與 `submitEveningAnswer`。
2. 合併由 workflow 在開工前執行（O-034，「## 合併 origin/main」為「是」）。你只解衝突並作出合併提交，不自己下 `git merge`。

## 檔案範圍
### 要做
- `apps/web/src/api/client.ts`（修改：解衝突，同時保留兩邊新增的方法，不改邏輯）
- `apps/web/src/api/mock/index.ts`（修改：解衝突，同時保留兩邊新增的方法，不改邏輯）
- `apps/web/src/api/supabase/index.ts`（修改：解衝突，同時保留兩邊新增的方法，不改邏輯）
- `apps/web/src/api/test/fakes.ts`（修改：解衝突，同時保留兩邊新增的方法，不改邏輯）
- `apps/web/src/api/evening-client.test.ts`（修改：只新增本單編號的案例，不改既有名稱與斷言）
- `docs/reports/T-037b-fix1.md`（新增：本輪報告，含「權限被拒」一節）
### 其他角色（Claude Code 不改）
- `docs/qa/mutants/T-037b.json`（QA：`task/T-037b` 上的突變清單；不得修改或刪除）
- `docs/qa/mutants/T-026.json`（QA：合併自 main；不得修改或刪除）
- `apps/web/src/api/evening-client.qa.test.ts`（QA：既有或後續探針；不得修改或刪除）
- `apps/web/src/audio/evening-recorder.qa.test.ts`（QA：既有或後續探針；不得修改或刪除）
### 範圍外
- `packages/**`
- `supabase/**`
- `package.json`
- `apps/web/package.json`
- `pnpm-lock.yaml`
- `.dependency-cruiser.cjs`
- `eslint.config.js`
- `vitest.config.ts`
- `tooling/**`
- `docs/design/**`
- `docs/tasks/**`
- `.github/**`
- `.claude/**`
- `CLAUDE.md`

## 限制
- 不改任何方法的邏輯或簽名，不加依賴。main 帶進來且沒有衝突的檔（含首頁、早上閱讀頁、E2E）不得再改。
- 不得修改、刪除、改名、rebase、amend 或 force push 分支上的 QA commit。不得新增、修改、刪除或改名任何 `**/*.qa.test.ts`、`**/*.qa.test.tsx` 與 `docs/qa/` 下的檔案。
- 既有測試名稱不改；既有斷言不放寬、不刪。
- 正式程式不 `throw`、一律回 `Result`；不用 `any`、`as unknown as`、非空斷言、`eslint-disable`、`@ts-ignore`；不提交 `.only`／`.skip`。
- 父單允許、但本單除要做所列以外不改的檔，要動就停下，寫進報告。

## 驗證方式
`pnpm check` 跑到通過；任務單不另列指令。E2E 與 `ci-ok` 以 PR 觸發的 CI 為準。

## 結束時
1. 在指定的分支上 commit 並 push，不得動 main。
2. 把結果寫到 docs/reports/T-037b-fix1.md：完成摘要、變更檔案、測試結果、未完成事項、需要人類決定的問題。
3. 測試結果、突變結果、權限被拒以 workflow 自動產生的摘要與 PR 觸發的 CI run 為準，報告不重貼。
