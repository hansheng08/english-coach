# T-034a-fix1：三個測試檔拿掉六個方法的選填判斷、TC-17 掃描範圍對齊 AC-T34-14（QA 退件，lint 50 個錯誤）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack、poteto-mode，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-034a。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-034a-fix1:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack、poteto-mode 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T34-14) (TC-17) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-16）｜憲章 v7 §13（修訂 2026-12-06 第 2 條，≤60 行小修正單）｜交棒模式 C｜類型：測試修正（修正輪）｜修正輪次：第 1 輪（QA 退件；`task/T-034a` head `96edd2c`）｜原任務單 `docs/tasks/T-034a.md` v1.1 的 AC 與 TC 照舊有效；本單不改產品碼、AC、契約或架構，沿用 `AC-T34-14`、`TC-17`，不新增編號。
## 分支
`task/T-034a`（沿用既有分支，從 head `96edd2c` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。
- 單獨執行 `git fetch origin`、`git switch task/T-034a`、`git branch --show-current`（須印 `task/T-034a`）、`git log --oneline -3`（最新一筆須為 `96edd2c` 或其後只屬於本單的 commit；不是就**停下**）。結束時只用 `git push -u origin task/T-034a`；不 merge、不 rebase、不 force push。
- 本任務單只在 main：先整份讀完，之後要重看就用 `git show origin/main:docs/tasks/T-034a-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。
## 背景
- QA 退件：`96edd2c` 的範圍內實作符合 AC-T34-14 前半（六個方法必填、typecheck 通過），但 AC 要求整個 `apps/web/src/api/` 沒有為這六個方法寫的 `?.`、`??`、`=== undefined`，且 `pnpm check` 通過。push CI run 49595428633 的 lint 有 50 個 no-unnecessary-condition：`apps/web/src/api/mock/mock.test.ts` 24、`apps/web/src/api/supabase/supabase.test.ts` 23、`apps/web/src/api/shadow-client.test.ts` 3，沒有其他檔。這三個檔不在 T-034a「要做」，Claude 依限制停下（見 `docs/reports/T-034a.md`）。
- TC-17 目前只讀 11 個手選來源檔，沒掃到這三個測試檔；它的比對式名稱前沒有字邊界，擴大後會把 `preview?.` 的 `review` 誤判成命中。
## 目標
1. 三個測試檔裡，對六個方法的呼叫（例如 `client.planToday?.()`）與對其回傳結果的選填判斷（`plan?.ok`、`cards === undefined ||`、`!== undefined` 等）全部拿掉，直接用必填寫法。不刪除、不弱化、不改任何既有斷言與測試名稱；改完斷言只會更嚴。
2. `apps/web/src/api/client-required.test.ts` 的 TC-17 改為掃 AC-T34-14 寫的範圍：`apps/web/src/api/`、`features/noon/**`、`features/home/**`、`features/morning/**`、`ui/noon-list/flow.ts`，遞迴所有 `.ts`／`.tsx`，包含測試檔與三個本單修的測試檔。檔案清單用 `import.meta.glob(..., { query: '?raw', import: 'default', eager: true })`（`apps/web/src/project-rules.test.ts` 已這樣用），不加 Node 型別；比對式六個名稱前加字邊界，不誤中 `preview`。
3. 豁免只有一種：測試輔助函式用自己的選項物件提供預設值（例如 `s.review ?? …`、`o.client?.checkin ?? …`，lint 已確認那些選項本來就是選填）。不得用整檔排除或名單排除；其他命中就改掉。命中的檔若是 `*.qa.test.ts(x)` 就停下，寫進報告。
## 介面
不新增、不修改任何型別、API、契約；不動產品碼。
## 驗收標準
- **AC-T34-14**（ARCH §9.1.7 過渡 2、3；沿用，文字不改）`ApiClient` 的 `planToday`、`listCards`、`listReviewedCardIds`、`getSrsSettings`、`review`、`checkin` 是必填；`apps/web/src/api/`、`features/noon/**`、`features/home/**`、`features/morning/**`、`ui/noon-list/flow.ts` 沒有為這六個方法寫的 `?.`、`??`、`=== undefined`；`makeTestApiClient` 仍為它們回 `not stubbed:`；`pnpm check` 通過，既有測試（含 QA 探針）預期照樣通過，畫面與行為不變。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-17 | AC-T34-14 | 靜態：整個範圍沒有殘留判斷 | 掃描上述全部目錄與檔案（含三個測試檔），找六個名稱的 `?.`、`??`、`=== undefined` | 除上述唯一豁免外找不到；`pnpm lint` 不再有 no-unnecessary-condition |
## 檔案範圍
### 要做
- `apps/web/src/api/mock/mock.test.ts`（修改：只拿掉六個方法及其結果的選填判斷）
- `apps/web/src/api/supabase/supabase.test.ts`（修改：同上）
- `apps/web/src/api/shadow-client.test.ts`（修改：同上）
- `apps/web/src/api/client-required.test.ts`（修改：TC-17）
- `docs/reports/T-034a-fix1.md`（新增：簡短修正報告）
### 其他角色（Claude Code 不改）
- `apps/web/src/api/mock/mock-t062.qa.test.ts`（QA 擁有）
- `apps/web/src/api/noon-client.qa.test.ts`（QA 擁有）
- 其他所有 `*.qa.test.ts`、`*.qa.test.tsx`（QA 擁有）<!-- tl-not-path -->
### 不做
- 任何產品碼、其他測試、`docs/tasks/`、`docs/TASKS.md`、`apps/web/test/*.d.ts`，不加 `@types/node`。
## 限制
- 只修改「要做」的檔案，不新增依賴，不加 `eslint-disable`、`@ts-ignore`、`@ts-expect-error`，不用 `any`；需要動其他檔案就停下並寫進報告。
## 驗證方式
- **必須實際執行**根目錄 `pnpm typecheck`、`pnpm lint`、`pnpm check`，三個都要通過；沒跑或失敗就停下，在報告寫明，不得寫成已通過。
- `git diff --name-only 96edd2c..HEAD` 只包含上述五個檔案。
## 結束時
1. 在 `task/T-034a` commit 並 `git push -u origin task/T-034a`；不得動 `main`、不得開 PR。
2. 報告放 `docs/reports/T-034a-fix1.md`（不貼測試輸出、不手打數字）。
