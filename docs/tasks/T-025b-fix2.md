# T-025b-fix2：補測殺掉 QA-53 未殺死的 20 個突變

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
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T25-45) (TC-68) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-07）｜憲章 v7 §13（規格式修正單；修訂 2026-12-06 第 2 條）｜交棒模式 C｜類型：library（修正輪）｜修正輪次：第 2 輪（QA-53：產品正確、測試漏殺 20 個突變；`task/T-025b` head `1b6bbc6`）
- 原任務單：`docs/tasks/T-025b.md` v1.7 的 AC-T25-20～29、33～43 與 TC-30～43、47～66，以及 T-025b-fix1 的 AC-T25-44、TC-67 照舊有效（既有測試名稱不得刪改）。本單 AC 從 AC-T25-45、TC 從 TC-68 接著編。
- 派工的任務編號是 `T-025b-fix2`。從現有 `task/T-025b` head `1b6bbc6` 繼續，不併 main、不重建分支、不重做已完成的工作、不改寫或 rebase 既有 commit、不改產品程式。預估 20 回合；30 回合還沒收尾就停下，commit 已做完的部分並寫進報告。依據：QA-53；突變檔已在 head `1b6bbc6`。
## 分支
`task/T-025b`（沿用既有分支，從 head `1b6bbc6` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。照 run-task 第 2 步單獨執行 `git fetch origin`，再 `git switch task/T-025b`，再 `git branch --show-current` 確認印出 `task/T-025b`，再 `git log --oneline -3`：最新一筆應為 `1b6bbc6` 或其後只屬於本單的 commit，不是就**停下**。結束時只用 `git push -u origin task/T-025b`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。
## 背景
QA-53 退件：產品行為正確，但突變清單有 20 筆未被殺死（對應父單 AC-T25-21、AC-T25-23、AC-T25-24）。`noon.ts`：M34–42、M44、M45、M47（`plain_en` 5–25 詞且無換行、虛詞、`context_zh` 1–60 字且含漢字、干擾項恰 3 個、blocks 3–6 且 chunk 只佔 1 塊）。`enrich.ts`：M22–26（`enrichBatch` 的逾時、輸出上限、重複或未送出的 `i`、標籤剝除無直接測試）。`prepare-noon.ts`：M7、M8（只填空的中文意思與 synonyms）。`prepare.ts`：M30（`PREGENERATE_TTS_TIMEOUT_MS`）。不改產品行為、既有 AC、契約或架構。
## 目標
只新增或加強測試，讓突變清單每一筆都被殺死。不改產品程式，不放寬或刪除既有測試，不刪改突變檔或 QA 探針。回合盡量少：確認分支、只改「要做」檔、跑驗證、寫報告、push。可用 `node tooling/run-mutants.mjs --file docs/qa/mutants/T-025b.json --out /tmp/t025b-mutants.json` 核對；若被權限擋下，不得拆指令或換寫法繞過，記進「權限被拒」，以對準這 20 筆來補測，正式結果以 CI 為準。
## 介面
不改任何契約、匯出型別、常數或產品行為。
## 驗收標準
- **AC-T25-45**（對應 AC-T25-21、AC-T25-23、AC-T25-24）突變清單裡每一筆都被測試殺死。至少補齊上述 20 筆：`plain_en`／虛詞／換行、`context_zh` 長度與漢字、干擾項恰 3、blocks 3–6 且 chunk 只佔 1 塊、`enrichBatch` 逾時與輸出上限與重複或未送出的 `i` 與標籤剝除、只填空的 meaningZh／synonyms、`PREGENERATE_TTS_TIMEOUT_MS` 不得被改成其他值而不紅。既有測試名稱一律保留，新增或加強的測試名稱須含 `(AC-T25-45)` 與對應 TC。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-68 | AC-T25-45 | plain_en 與虛詞 | 詞數 4 與 26、含換行、只靠虛詞拼出 chunk（M34–37） | 各案失敗；合法 5–25 詞仍通過 |
| TC-69 | AC-T25-45 | context_zh | 空字串、61 字、無漢字（M38–40） | 各案失敗；1–60 且含漢字通過 |
| TC-70 | AC-T25-45 | 干擾項與 blocks | 干擾項 4 個；blocks 2 或 7 個、或 chunk 佔超過 1 塊（M41、M42、M44、M45、M47） | 各案失敗；恰 3 個干擾項、3–6 塊且 chunk 只佔 1 塊通過 |
| TC-71 | AC-T25-45 | enrichBatch | 逾時值、輸出上限、重複 `i`、未送出的 `i`、來源句含標籤（M22–26） | 與現行實作一致；放寬或略過這些檢查的實作會讓測試失敗 |
| TC-72 | AC-T25-45 | 只填空欄 | 已有中文意思或 synonyms 的卡再 enrich（M7、M8） | 不覆寫已有值；只填空欄 |
| TC-73 | AC-T25-45 | TTS 逾時常數 | 讀 `PREGENERATE_TTS_TIMEOUT_MS`（M30） | 即為 8000；改成其他值則失敗 |
## 檔案範圍
### 要做
- `packages/domain/src/noon.test.ts`（修改：只新增或加強測試，不放寬、不刪既有案例）
- `supabase/functions/_shared/ai/enrich.test.ts`（修改：同上，補 `enrichBatch` 直接測試）
- `supabase/functions/_shared/plan/prepare-noon.test.ts`（修改：同上，只填空欄）
- `supabase/functions/_shared/plan/prepare.test.ts`（修改：同上，逾時常數）
- `docs/reports/T-025b-fix2.md`（新增：本輪報告，含「權限被拒」）
### 其他角色（Claude Code 不改）
- `docs/qa/mutants/T-025b.json`（QA：已在 head `1b6bbc6`；不得刪改）
## 限制
- 不改既有 AC、契約、架構或產品程式；不加依賴；除「要做」列出的檔案外一律不改；只 push `task/T-025b`；不用 `any`、`as unknown as`、非空斷言、`eslint-disable`、`@ts-ignore`。
- 不得新增、修改、刪除或改名任何 `**/*.qa.test.ts`、`supabase/tests/qa_*.sql`、突變檔與 `docs/qa/` 下的檔案。這些路徑不列「範圍外」（避免與「其他角色」重疊觸發 TL-FIX-OVERLAP）。
- 不放寬或刪除既有測試，不重做已完成的功能。
## 驗證方式
`pnpm check` 跑到通過。可用上一節的 run-mutants 核對，但正式結果以 PR 觸發的 CI（含突變）為準。任務單不另列指令。
## 結束時
1. 在指定的分支上 commit 並 push，不得動 main。
2. 把結果寫到 docs/reports/T-025b-fix2.md：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
3. 測試結果、突變結果、權限被拒以 workflow 自動產生的摘要與 PR 觸發的 CI run 為準，報告不重貼。
