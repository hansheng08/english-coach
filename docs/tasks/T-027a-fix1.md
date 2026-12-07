# T-027a-fix1：POST /cards 有值時未套 E1／S1／C3（QA-51 D-1）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-027a。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-027a:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T27-17) (TC-14) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.0（2026-12-07）｜憲章 v7 §13（規格式修正單；修訂 2026-12-06 第 2 條）｜交棒模式 C｜類型：library（修正輪）｜修正輪次：第 1 輪（QA-51 缺陷 D-1，中嚴重度；`task/T-027a` head `861ad8d`）
- 原任務單：`docs/tasks/T-027a.md` v1.1 的 AC-T27-1～9、15、16 與 TC-1～13 照舊有效（既有測試名稱不得刪改）。本單 AC 從 AC-T27-17、TC 從 TC-14 接著編。
- 派工的任務編號是 `T-027a-fix1`。從現有 `task/T-027a` head `861ad8d` 繼續，不併 main、不重建分支、不重做已完成的工作、不改寫或 rebase 既有 commit。預估 10 回合、15 回合停。依據：QA-51 缺陷 D-1（中）；AC-T27-1（有值時 exampleEn 用 E1、synonyms 用 S1、meaningZh 用 C3）；ARCH §4.22.4（`chunkKey` 只給測試與 mock）。

## 分支
`task/T-027a`（沿用既有分支，從 head `861ad8d` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。照 run-task 第 2 步單獨執行 `git fetch origin`，再 `git switch task/T-027a`，再 `git branch --show-current` 確認印出 `task/T-027a`，再 `git log --oneline -3`：最新一筆應為 `861ad8d` 或其後只屬於本單的 commit，不是就**停下**。結束時只用 `git push -u origin task/T-027a`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。

## 背景
QA-51 D-1：`POST /cards` 的 `exampleEn`、`synonyms`、`meaningZh` 有值時，`CreateCardRequestSchema.safeParse` 只驗格式，沒套 AC-T27-1 明寫的 E1、S1、C3，也沒把 trim 後的值寫入。重現：chunk `take ownership` 配不含 chunk 的 exampleEn 回 200；chunk `push back` 配 synonyms `['push back','resist']` 回 200。另：`text-rules.ts` 的 S1 使用 `chunkKey`，違反 ARCH §4.22.4。

## 目標
handler 在 schema 驗完後，對有值欄位用 domain 的 `checkExampleEn`、`checkSynonyms`、`checkMeaningZh` 驗證，失敗回 `validation`（HTTP 400，`issues[].path` 為請求欄位名字串），通過則把 trim 後的值交給 `createCard`。`text-rules.ts` 不得使用 `chunkKey`；S1「不等於 chunk、不重複」與 E1「含 chunk」改用檔案內部簡單正規化。不改既有 AC、契約或回應形狀。

## 介面
不改 `CreateCardRequestSchema`、`CreateCardResponseSchema` 與 HTTP 回應形狀。`checkExampleEn`、`checkSynonyms`、`checkMeaningZh` 的匯出簽章不變。新增只在 `text-rules.ts` 內部使用的正規化：`toLowerCase`、`trim`、把連續空白壓成一個；不匯出、不引用 `chunkKey`。

## 驗收標準
- **AC-T27-17**（AC-T27-1、§5.8.1）`POST /cards` 在 `CreateCardRequestSchema.safeParse` 成功後，對有值的 `exampleEn`、`synonyms`、`meaningZh` 分別呼叫 `checkExampleEn`、`checkSynonyms`、`checkMeaningZh`（傳入同一請求的 `chunk`）；任一失敗回 `validation`、HTTP 400，`issues[].path` 為該欄位名（`exampleEn`／`synonyms`／`meaningZh`）；通過則以回傳的 trim 後值寫入，不得寫入未 trim 的原字串。省略的欄位不呼叫對應檢查。
- **AC-T27-18**（§4.22.4、§5.8.1）`packages/domain/src/text-rules.ts` 不得 import 或呼叫 `chunkKey`。E1「含 chunk」與 S1「不等於 chunk、不重複」的比對，只用本檔內部的簡單正規化（`toLowerCase`、`trim`、連續空白壓成一個），不得用 `detectChunkHits` 做「含 chunk」判斷。其餘 E1／S1／C3 規則（字數、禁止「/」與換行、漢字等）不變。

## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-14 | AC-T27-17 | 例句不含 chunk | `POST /cards`：chunk `take ownership`，exampleEn 為格式合格但不含該 chunk 的句子 | HTTP 400、`validation`，issues path 為 `exampleEn`，不寫卡 |
| TC-15 | AC-T27-17 | 同義詞等於 chunk | chunk `push back`，synonyms `['push back','resist']`（格式合格） | HTTP 400、`validation`，issues path 為 `synonyms`，不寫卡 |
| TC-16 | AC-T27-17 | 中文意思不合 C3 | chunk 合格，meaningZh 為不含漢字的 `'OK'` | HTTP 400、`validation`，issues path 為 `meaningZh`，不寫卡 |
| TC-17 | AC-T27-18 | 簡單正規化、不用 chunkKey | E1：空白與大小寫不同但正規化後含 chunk 應通過、正規化後仍不含應失敗；S1：正規化後等於 chunk 或彼此重複應失敗、僅連字號不同（如 `Take-Ownership` 對 `take ownership`）不得再當相等；並確認 `text-rules.ts` 無 `chunkKey` | 符合本單正規化；檔案不出現 `chunkKey` |
## 檔案範圍
### 要做
- `supabase/functions/api/cards.ts`（修改：safeParse 成功後對有值欄位做檢查，失敗回 validation，createCard 用 trim 後的值）
- `supabase/functions/api/cards.test.ts`（修改：只新增本單 TC，不刪不改既有測試名稱）
- `packages/domain/src/text-rules.ts`（修改：移除 `chunkKey`；E1／S1 比對改內部正規化）
- `packages/domain/src/text-rules.test.ts`（修改：新增 TC-17；既有 TC-2 名稱不改。`['Take-Ownership','own it']` 對 `take ownership` 原預期失敗依賴 chunkKey，只准把這一則預期改為通過並在報告註明）
- `docs/reports/T-027a-fix1.md`（新增：本輪報告，含「權限被拒」）
## 限制
- 不改既有 AC、契約 schema、回應形狀；不加依賴；除「要做」列出的檔案外一律不改；只 push `task/T-027a`；不用 `any`、`as unknown as`、非空斷言、`eslint-disable`、`@ts-ignore`。
- 不得新增、修改、刪除或改名任何 `**/*.qa.test.ts`、`supabase/tests/qa_*.sql` 與 `docs/qa/` 下的檔案。這些路徑不列「範圍外」（避免與父單「其他角色」重疊觸發 TL-FIX-OVERLAP）。

## 驗證方式
`pnpm check` 跑到通過；任務單不另列指令。以 PR 觸發的 CI 為準。

## 結束時
1. 在指定的分支上 commit 並 push，不得動 main。
2. 把結果寫到 docs/reports/T-027a-fix1.md：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
3. 測試結果、突變結果、權限被拒以 workflow 自動產生的摘要與 PR 觸發的 CI run 為準，報告不重貼。
