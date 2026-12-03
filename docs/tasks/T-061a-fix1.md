# T-061a-fix1：補 TC-21 前端那一半的測試；三個 QA 探針的更新由 QA 負責

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-061a。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-061a:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T61-18) (TC-27) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。

- 撰寫者：TechLead｜版本：v1.0（2026-12-03）｜憲章 v7 §13（規格式修正單）｜交棒模式 C｜類型：library（修正輪）｜修正輪次：第 1 輪（run-task 47013044993 的 post-check，head `28cd8f1`：vitest 6 個失敗，全在 QA 擁有的三個檔；push CI run 47015569912 的 `check`（typecheck）與 `taskcheck` 也紅，原因相同）
- 原任務單：`docs/tasks/T-061a.md` **v1.1** 的 AC-T61-1～13、TC-1～21 照舊有效（ac-coverage 與 scope-check 把同分支的任務單一起算，既有測試名稱裡的編號不得刪改）。T-061b 已佔用 AC-T61-14～17、TC-22～26，所以本單 AC 從 AC-T61-18、TC 從 TC-27 接著編。
- 派工的任務編號是 `T-061a-fix1`。從現有 `task/T-061a` head 繼續，不併 main、不重建分支、不重做已完成的工作。
- **派工前條件（未滿足不派工）**：
  1. 本單所在的文件 PR 已合併進 main（scope-check 與 ac-coverage 只讀 main 上的任務單；本單的「要做」兩個前端測試檔不在父單的「要做」，沒進 main 前會被 scope-check 擋下）。
  2. QA 已用 `[QA]` commit 把「其他角色」三個探針更新並 push 到 `task/T-061a`。沒更新前，post-check 的 vitest 與 typecheck 仍會因這三個檔而紅，與本單的工作無關。

## 分支
`task/T-061a`（沿用既有分支，從現在的 head `28cd8f1` 或其後只屬於 `[QA]` 的 commit 繼續；不建立新分支、不從 main 重建、**不把 main 併進來**）。
- workflow 把工作區放在 `task/T-061a` head 的 detached HEAD。照 run-task 第 2 步單獨執行 `git fetch origin` 後，**再單獨執行 `git switch task/T-061a`**，之後單獨執行 `git branch --show-current`，確認印出 `task/T-061a`。再單獨執行 `git log --oneline -3`：最新一筆應該是 `[Claude] T-061a …`（`28cd8f1`）或其後的 `[QA]` commit；不是就**停下**。
- 結束時只用 `git push -u origin task/T-061a`。不得建立、commit 或 push `task/T-061a-fix1` 或任何其他分支。不執行任何 `git merge` 開頭的指令（含 `git merge-base`，會被權限擋下），也不 rebase、cherry-pick、force push。
- `git switch task/T-061a` 被擋或失敗、或之後印出的不是 `task/T-061a`：**停下**，什麼都不改、不 commit，在最後的回覆寫明原因後結束。
- 本任務單只在 main：先整份讀完，之後要重看就用 `git show origin/main:docs/tasks/T-061a-fix1.md`；不要 commit `docs/tasks/` 下的任何檔案。

## 背景（開始前先讀）
- **回合預算**：預估 12 個回合內做完（在兩個既有測試檔各補一條測試並寫報告）。`pnpm check` 最多跑兩次。25 個回合還沒做完就停下，commit 已完成的部分，把沒做完的寫進報告。不要重讀整份 ARCHITECTURE，不要重做 T-061a。
- **失敗經過**（證據：run 47013044993 的 post-check 與 Claude 執行紀錄；push CI run 47015569912）：post-check 的 vitest 共 6 條失敗、都在三個 QA 擁有的檔；Claude 與 verify 成功，scope-check、report-lint 通過。沒有任何一條失敗在 Claude 寫的檔案裡。
  - `supabase/functions/_shared/db/plan-store-t025a.qa.test.ts` 兩條：`(QA-5) complete writes every column, clears failure and error`（逐欄比對 `complete` 的 update，名單三欄已依 ARCHITECTURE v1.23 不再寫入，期望值裡多了 `card_ids`、`noon_items`、`seed_remaining`）與 `(QA-5) a pending row keeps its claimed_at`（`readPlan` 的 `toEqual` 只比 `plan` 與 `claimedAt`，父單依任務單讓 `StoredPlan` 多了 `noon`、`frozen`）。
  - `supabase/functions/_shared/plan/prepare-t025a.qa.test.ts` 三條（QA-4）：讀 `completed[0]?.cardIds`，`CompleteInput` 已無此欄，得到 `undefined`。
  - `tooling/t056-migration.qa.test.ts` 一條：`(QA-1) (AC-T56-1) (TC-1)`，要求 T-056 的 migration 是所有 migration 裡最新的；父單固定的 `20261202184117_daily_plan_noon_lease.sql` 必然更晚。T-061b 的 migration 也會讓它不過，QA 更新時要一併考慮。
  - typecheck 另外在前兩個檔報了 6 個型別錯誤（`CompleteInput` 沒有 `noonItems`、`cardIds`），lint 報了 4 個連帶的 `no-unsafe-assignment`，同樣只在這兩個檔。
- **分類**：6 條都是「任務單漏列、需由 QA 更新」，不是 Claude 的程式錯。父單「其他角色」只列了前兩個檔的 QA-5 逐欄比對與 QA-4，漏了 `(QA-5) a pending row keeps its claimed_at` 與 `tooling/t056-migration.qa.test.ts`；本單「其他角色」補齊，父單 v1.1 不改。這些檔依憲章屬 QA，Claude 一個字都不改。
- **Claude 這一側唯一的缺口**：父單 TC-21 的「前端 mock 與 builders 的 ready 計畫帶 `noonFallbackReason: null`，`makePlan` 能覆寫該欄」沒有任何測試鎖定，因為父單沒把前端測試檔列進範圍；父單報告也寫了這一段沒有新增測試。ac-coverage 因為 TC-21 的路由部分有測試所以沒紅，但 AC-T61-13 的前端半邊沒被鎖住。本單補它。

## 目標
在兩個既有前端測試檔各補**恰好一條**測試（名稱含 `(AC-T61-18) (TC-27)`），鎖住前端 ready 計畫的 `noonFallbackReason` 預設為 `null` 且 `makePlan` 能覆寫。不改產品程式，不改任何既有測試的名稱或預期，不碰 QA 擁有的檔。

## 介面
不新增型別、表或 API，不改產品程式。本單只新增兩條測試。

## 驗收標準
- **AC-T61-18**（§5.1.1；補父單 TC-21 的前端半邊）`apps/web/src/features/noon/session.test.ts` 新增恰好一條測試：`makePlan` 不帶覆寫時，ready 計畫的 `noonFallbackReason` 是 `null`；帶 `'no_consent'` 時是該值；帶 `null` 時仍是 `null`。`apps/web/src/api/mock/mock.test.ts` 新增恰好一條測試：mock 的預設中午 ready 計畫（`noon.ts` fixture 經 mock api 讀出）帶 `noonFallbackReason` 這個鍵、值是 `null`，且整個計畫通過 `DailyPlanSchema` 解析。兩條的名稱都含 `(AC-T61-18) (TC-27)`，後接一句英文說明，並且通過；既有的 `it` 名稱沒有任何一條被刪改（含 `makePlan` 的既有測試與其預期）；不改任何產品程式。

## 測試案例清單
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-27 | AC-T61-18 | 前端 ready 計畫的降級原因 | `makePlan()`；`makePlan({ noonFallbackReason: 'no_consent' })`；`makePlan({ noonFallbackReason: null })`；mock api 的預設中午 ready 計畫 | `null`；`'no_consent'`；`null`；帶該鍵、值為 `null`，且 `DailyPlanSchema` 解析成功 |

## 測試的寫法
- 只用既有的 `makePlan`、既有的 mock api 讀取方式（照 `mock.test.ts` 其他中午案例的做法）與 `DailyPlanSchema`，全部是純資料、不連網、不連資料庫、不寫固定等待。不新增輔助函式、不新開測試檔。
- 新測試分別放在各檔最貼近的既有 `describe` 裡，不動既有案例。名稱含 `(AC-T61-18) (TC-27)`，順序與括號照寫（ac-coverage 用 `includes` 比對）。
- 不貼測試程式；測試內容由你依上表自己寫，不要複製其他測試。

## 檔案範圍
### 要做
- `apps/web/src/features/noon/session.test.ts`（修改：只新增一條測試；既有 `it` 與 import 以外的內容一個字都不動）
- `apps/web/src/api/mock/mock.test.ts`（修改：只新增一條測試；既有 `it` 一個字都不動）
- `docs/reports/T-061a-fix1.md`（新增：本輪報告。不要寫到、也不要改 `docs/reports/T-061a.md`）
### 其他角色（Claude Code 不改）
- `supabase/functions/_shared/db/plan-store-t025a.qa.test.ts`（QA：`(QA-5) complete writes every column, clears failure and error` 的期望拿掉名單三欄；`(QA-5) a pending row keeps its claimed_at` 的 `toEqual` 容許 `StoredPlan` 新增的 `noon`、`frozen`；`CompleteInput` 沒有的 `noonItems`、`cardIds` 型別錯誤；以 `[QA]` commit 更新）
- `supabase/functions/_shared/plan/prepare-t025a.qa.test.ts`（QA：三條 QA-4 改讀凍結的名單，不再讀 `completed[0]?.cardIds`，同時消掉型別錯誤；以 `[QA]` commit 更新）
- `tooling/t056-migration.qa.test.ts`（QA：`(QA-1) (AC-T56-1) (TC-1)` 不再要求 T-056 的 migration 比所有 migration 都新；T-061a、T-061b 之後每多一支 migration 都會讓舊寫法再紅一次；以 `[QA]` commit 更新）
### 範圍外
本單「範圍外」**不得**列入父單 T-061a「要做」已允許的路徑，也不得列入本單的「要做」（scope-check 把同一 `## 分支` 的任務單聯集，且先比範圍外）。
- `supabase/config.toml`、`packages/domain/**`、`supabase/functions/_shared/ai/**`、`supabase/functions/_shared/news/**`、`supabase/functions/_shared/settings/**`、`supabase/functions/_shared/providers/**`
- `test/e2e/**`、`package.json`、`apps/web/package.json`、`pnpm-lock.yaml`、`.dependency-cruiser.cjs`、`eslint.config.js`、`vitest.config.ts`
- `docs/tasks/**`、`.github/**`、`.claude/**`、`CLAUDE.md`
- 前端除了上列兩個測試檔與父單允許的兩個檔以外的檔案，也不在本單（父單範圍外那一條前端條目照舊，本單「要做」只多出這兩個測試檔）。

## 限制
- 不加依賴；不改產品程式（`builders.ts`、`noon.ts` fixture 都不動）；不新增 migration、端點或欄位。根目錄 `package.json` 與 `.dependency-cruiser.cjs` 不動，所以 `tooling/o010.test.mjs`（TC-15）、`tooling/arch-rules.test.ts`（TC-24）不在範圍內。
- **不改、不刪、不改名任何 main 上或 `task/T-061a` 上已有的測試名稱**。需要動「要做」以外的檔案就停下，寫進報告（強制規則第 6 條）。
- 不用 `any`、`as unknown as`、非空斷言、`eslint-disable`、`@ts-ignore`；`it.skip`／`it.only`／`describe.only`／`test.only` 不得提交。不刪除任何檔案。
- **QA 擁有的檔案不碰**：不得新增、修改、刪除或改名任何 `**/*.qa.test.ts`、`**/*.qa.test.tsx`、`supabase/tests/qa_*.sql` 與 `docs/qa/` 下的檔案。`docs/qa/**` 與 `**/*.qa.test.ts` 不列進「範圍外」。「其他角色」三個探針若還沒由 QA 更新、`pnpm check` 因它們而紅，**停下**，寫進報告，不要為了變綠去動它們或改產品程式。

## 不在本單
- 三個 QA 探針的更新（QA）。`StoredPlan` 的 `noon.fallbackReason`、`frozen` 兩個欄位的位置（內部型別，不在契約；父單報告已提出，維持現狀）。T-061b、T-025b、前端畫面。
- 讓 QA 探針免於「任務單改了介面就紅」的機制（另開單，不在本修正輪）。

## 驗證方式
`pnpm check` 跑到通過（前提是 QA 已更新三個探針）；任務單不另列指令。判定看 push 觸發的 CI run 與 PR 的 CI：`taskcheck` 的 ac-coverage 對 `task/T-061a` 的 AC-T61-1～13、18 與 TC-1～21、27 都要有通過的測試。pgTAP 由 PR CI 的 `db` job 驗證，本單沒有資料庫變更。

## 結束時
1. 在指定的分支上 commit 並 push，不得動 main。commit 與 push 照 run-task 第 6 步分成各自單獨的呼叫（`git add` 加明確路徑、`git commit`、`git push -u origin task/T-061a`）。
2. 把結果寫到 docs/reports/T-061a-fix1.md：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題（若有）；並寫明有沒有逼近回合上限。不要寫到、也不要改 docs/reports/T-061a.md。報告全文不超過 60 行，並含「權限被拒」一節。
3. 測試結果、突變結果、權限被拒以 workflow 自動產生的摘要與 PR 觸發的 CI run 為準，報告不重貼。
