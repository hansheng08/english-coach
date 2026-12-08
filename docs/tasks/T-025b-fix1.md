# T-025b-fix1：t055 靜態檢查未對齊 PlanLlm／PlanLlmFailure

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-025b。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-025b:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T25-44) (TC-67) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-07）｜憲章 v7 §13（規格式修正單；修訂 2026-12-06 第 2 條）｜交棒模式 C｜類型：library（修正輪）｜修正輪次：第 1 輪（T-025b run 47770892167 超過 max-turns；`task/T-025b` head `eae290d`）
- 原任務單：`docs/tasks/T-025b.md` v1.7 的 AC-T25-20～29、33～43 與 TC-30～43、47～66 照舊有效（既有測試名稱不得刪改）。本單 AC 從 AC-T25-44、TC 從 TC-67 接著編。
- 派工的任務編號是 `T-025b-fix1`。從現有 `task/T-025b` head `eae290d` 繼續，不併 main、不重建分支、不重做已完成的工作、不改寫或 rebase 既有 commit。預估 8 回合；15 回合還沒收尾就停下，commit 已做完的部分並寫進報告。依據：父單已推送，全量測試只剩靜態檢查那一條正規表示式未對齊 `PlanLlm`／`PlanLlmFailure`。QA 會先把兩個探針的 `[QA]` commit 推到同一分支；你到場時它們應已在上面，不得改 `*.qa.test.ts`。

## 分支
`task/T-025b`（沿用既有分支，從 head `eae290d` 或其後只屬於本單或 QA 探針的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。照 run-task 第 2 步單獨執行 `git fetch origin`，再 `git switch task/T-025b`，再 `git branch --show-current` 確認印出 `task/T-025b`，再 `git log --oneline -3`：最新一筆應為 `eae290d`、或其後的 `[QA]` commit、或其後只屬於本單的 commit，不是就**停下**。結束時只用 `git push -u origin task/T-025b`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。

## 背景
父單 run 47770892167 因 314 回合超過上限 200 被判失敗，但產品工作已推到 `eae290d`。全量 `typecheck`／`test` 紅燈三處：兩個 `*.qa.test.ts` 由 QA 改；剩下 `tooling/t055-static.test.ts` 對 `PlanDeps.llm` 的那一條 `toMatch` 仍要求 `Result<RewriteDeps, AppError>`，與現行 `PlanLlm`（錯誤型別 `PlanLlmFailure`）不符。不改產品行為、既有 AC、契約或架構。

## 目標
只改上述那一條正規表示式（必要時在同一則測試名稱追加本單編號），讓它對齊現行 `PlanLlm`／`PlanLlmFailure`，且 `pnpm typecheck`、`pnpm test`、`pnpm db:test` 全通過。不重做已完成功能，不改產品程式。回合盡量少：確認分支與 QA commit、只改「要做」檔、跑驗證、寫報告、push。

## 介面
不改任何契約、匯出型別或 handler。`PlanDeps.llm` 維持父單已寫的 `PlanLlm`。

## 驗收標準
- **AC-T25-44** `tooling/t055-static.test.ts` 裡對 `PlanDeps.llm` 的那一條 `toMatch` 正規表示式，須與現行 `PlanLlm`（或等價寫出 `PlanLlmFailure`）一致，不得再要求 `Result<RewriteDeps, AppError>`。既有測試名稱裡的其他編號一律保留，並加上 `(AC-T25-44) (TC-67)`。不得改產品檔。

## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-67 | AC-T25-44 | 靜態檢查對齊現行型別 | 跑該則測試（父單已改過的備料核心檔） | 通過；正規表示式不再把 `AppError` 當 `llm` 的錯誤型別 |

## 檔案範圍
### 要做
- `tooling/t055-static.test.ts`（修改：只改上述一條正規表示式，並在同一則測試名稱追加本單編號）
- `docs/reports/T-025b-fix1.md`（新增：本輪報告，含「權限被拒」）

## 限制
- 不改既有 AC、契約、架構或產品程式；不加依賴；除「要做」列出的檔案外一律不改；只 push `task/T-025b`；不用 `any`、`as unknown as`、非空斷言、`eslint-disable`、`@ts-ignore`。
- 不得新增、修改、刪除或改名任何 `**/*.qa.test.ts`、`supabase/tests/qa_*.sql` 與 `docs/qa/` 下的檔案。這些路徑不列「範圍外」（避免與父單「其他角色」重疊觸發 TL-FIX-OVERLAP）。
- 不重做父單已完成的功能。

## 驗證方式
`pnpm typecheck`、`pnpm test`、`pnpm db:test` 都要通過，再跑 `pnpm check` 直到通過。若測試或 typecheck 仍紅且只在 `*.qa.test.ts`，停下寫進報告，不得改那些檔。任務單不另列指令。以 PR 觸發的 CI 為準。

## 結束時
1. 在指定的分支上 commit 並 push，不得動 main。
2. 把結果寫到 docs/reports/T-025b-fix1.md：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
3. 測試結果、突變結果、權限被拒以 workflow 自動產生的摘要與 PR 觸發的 CI run 為準，報告不重貼。
