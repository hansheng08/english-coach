---
name: run-task
description: 依 docs/tasks/<編號>.md 任務單執行開發、測試、修正或維運任務，並推送到任務單指定的分支。只在被明確呼叫時使用。
argument-hint: "[任務編號，例如 T-007]"
disable-model-invocation: true
allowed-tools: Read, Write, Edit, Glob, Grep, Bash(git *), Bash(pnpm install --frozen-lockfile*), Bash(pnpm install --no-frozen-lockfile), Bash(pnpm check *), Bash(pnpm typecheck *), Bash(pnpm lint *), Bash(pnpm arch *), Bash(pnpm test *), Bash(pnpm e2e *), Bash(pnpm check:ac*), Bash(pnpm db:test*)
---

# 執行任務單 $ARGUMENTS

你在 GitHub Actions 上無人值守地執行，沒有人能回答問題。依以下步驟完成任務單 $ARGUMENTS：

1. 讀取 CLAUDE.md 與 docs/tasks/$ARGUMENTS.md。任務單不存在時，輸出「找不到任務單 $ARGUMENTS」後結束，不要做任何修改。
2. 先單獨執行 `git fetch origin`，再以另一次單獨的 Bash 呼叫依任務單「分支」一節建立或切換分支（不要和 `ls` 等其他指令接在一起）。絕對不要在 main 上 commit。分支已存在（遠端已有該分支，或 workflow 已把工作區切到它）時，接在既有 head 上繼續：工作區已在該分支就不必再切，否則用 `git switch <分支>`；分支已存在時不得執行 `git switch -c <分支> origin/main`，也不得從 main 另起同名新歷史。只有分支尚不存在（第一次執行）時，才用 `git switch -c task/<編號> origin/main` 建立。要確認既有 commit，用單獨一條 `git log` 或 `git status`，不要用管線或 `head`。
3. 讀任務單「背景」列出的文件，只做「範圍：要做」列出的事；「範圍外」的事一律不做。QA 擁有檔（`**/*.qa.test.ts`、`supabase/tests/qa_*.sql`、`docs/qa/mutants/*.json`）只由 QA 新增或修改：你不得新增、修改、刪除或改名這些檔案（settings 已拒絕對它們 Write／Edit；workflow 會以 scope-check `--all-non-qa` 檢查你這次的每個 commit，碰到就判 `post_check_failed`）。
4. 依「驗證方式」執行建置與測試。失敗就修正程式直到通過；不得刪除、跳過或放寬測試來讓它通過。真的無法完成時，停止修改，並在報告中說明原因。workflow 在你結束後會在你推送的版本上再跑一次測試並產生自動驗證摘要，不需要把測試輸出搬進報告。任務單「驗證方式」列出 `pnpm db:test` 時，要跑到它印出 `db-test: OK` 為止（workflow 已在你開始前起好本機 Supabase；psql 在 pgTAP 測試失敗時仍 exit 0，成敗以 db-test 的輸出為準）。最後一次完整測試請用 `pnpm test --reporter=default --reporter=json --outputFile.json=<系統暫存目錄裡的檔>`，一般輸出照常印出，同時留下 Vitest JSON，給第 11 條的 `pnpm check:ac --results <該檔>` 用（不要用 `vitest list` 代替，它的名稱不展開 `each`）。
5. 把結果寫到 docs/reports/$ARGUMENTS.md：第 1 行 `# $ARGUMENTS 報告`；必有 `## 完成摘要`、`## 未完成事項`、`## 需要人類決定的問題` 與固定的 `## 權限被拒`（格式見下方「報告：權限被拒」），可加 `## 設計決定`、`## 變更檔案`、`## 測試結果`；全文 ≤ 80 行。不貼測試輸出、不寫測試或突變的數字（例如「共 N 個測試」）；workflow 在你結束後以 `tooling/report-lint.mjs` 檢查報告，不通過時這次執行判 `post_check_failed`。
6. `git add` 之前先照第 11 條跑 `pnpm check:ac`。commit 與 push 從第一次就分成三次各自獨立的 Bash 呼叫，依序為：`git add <明確檔案路徑…>`、`git commit -m "[Claude] $ARGUMENTS 摘要"`、`git push -u origin <分支名稱>`。每一次都只含那一條指令：不得用 `&&`、`;`、`|`、`2>&1` 或換行接其他指令或管線（複合的 push 會被 pushguard 擋下；擋下後再單獨送 push 會被 detect-resplit 判定為拆開重送，這次執行判 `summary_failed`，O-008 run 45418884942 就是這樣失敗的）。一律使用 `git add <明確檔案路徑>`，嚴禁使用 `git add -A`、`git add --all`、`git add .`、`git add -u`（會遭權限擋下並依第 12 條停下）。

7. 不要開 PR、不要合併、不要修改 main，也不要修改其他任務的任務單。不得執行 `git merge`（含 `git merge --abort`），也不得把 HEAD 重設回遠端舊尖端。例外只有一種：workflow 已在你開始前把 origin/main 併入既有分支、工作區處於進行中的 merge（有 `MERGE_HEAD`、有未合併路徑）時，只用編輯檔案、`git add <明確檔案路徑>`，再以 `git commit --no-edit` 或 `git commit -m "[Claude] $ARGUMENTS 摘要"` 完成它；不得加 `--no-verify`。
8. 任務單內容不清楚到無法判斷時，不要猜：把問題寫進報告的「需要人類決定的問題」，commit 並推送報告後結束。
9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數、突變結果、權限被拒與變更檔案由 workflow 的自動驗證摘要產生，貼在 run-task 留言與 job summary（憲章 v6 §13 第 9 條）。
10. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；停止該做法，記進報告的「權限被拒」一節（憲章 v6 §13 第 12 條）。workflow 會偵測拆開重送並判定這次執行失敗。
11. 推送前自查（O-041）：`git add` 之前先跑 `pnpm check:ac`（有留下第 4 步的 JSON 就加 `--results <該檔>`；不帶時它自己跑一次完整測試），它用和 CI 相同的輸入執行 ac-coverage，最後一行是 `ac-precheck: OK` 或 `ac-precheck: FAILED`。JSON 必須比工作樹裡每個已修改或未追蹤的檔都新，所以在寫報告之前跑，之後只改報告。紅燈時在同一個 run 補測試：測試名稱要同時帶 `(AC-…)` 與 `(TC-…)`（TC 列對應的 AC 也要出現），而且真的檢查該條件。最多兩輪（補測試、重跑算一輪）。不得改任務單、不得刪除或放寬測試、不得改 ac-coverage。AC 是「既有測試名稱不變」「某檔只補欄位」這類時，寫一個真的主張該事實的測試（讀檔、呼叫既有行為），不要寫空測試。兩輪後仍紅燈，或工具本身報輸入錯誤時，把原因寫進報告的「未完成事項」與「需要人類決定的問題」，照常 commit 與 push，不繞過、不拆開重送。

## 結束前

- 不使用 `Agent` 的 `run_in_background`，不用背景 Bash。子代理只用前景，必須等它回傳結果；不得在子代理未完成時結束對話，也不得以「稍後再做」收尾。
- 結束對話前，要保留的檔案都必須已 commit 並 push（沿用第 6 步三次獨立 Bash）。做不完時，把已完成的部分照常 commit 並 push，其餘寫進報告「未完成事項」。
- 某個做法被權限擋下時，其他已完成的檔案仍要 commit 並 push。只有 commit 或 push 本身被擋時，最後回覆列出已寫入但未提交的檔案路徑，並記進報告「權限被拒」一節。

## 有畫面的任務

任務單涉及畫面（`apps/web` 的 UI）時，先讀 `.claude/skills/frontend-design/SKILL.md`，再讀 `.claude/skills/frontend-design/PROJECT.md`。與 `docs/design/DESIGN.md` 衝突時以 DESIGN.md 為準。

## commit／push 與工具使用

一律使用 `git add <明確檔案路徑>`，嚴禁使用 `git add -A`、`git add --all`、`git add .`、`git add -u`（會遭權限擋下並依第 12 條停下）。讀檔、編輯與搜尋請直接用內建 Read／Edit／Write／Grep／Glob 工具，避免透過 Bash 呼叫 `sed` 或 `head`（`cat`、`grep`、`ls` 也一樣被擋；不要把它們和 git 指令接在同一條 Bash 裡）。

## 報告：權限被拒（必填）

報告固定有這一節，即使沒有被擋：

```
## 權限被拒
- 次數：<N> 次（沒有就寫「0 次」）
- 被擋的指令：
  - `<工具>`：`<被擋的指令原文>`
- 後續處理：<停下、改用任務單允許的做法，或寫進「需要人類決定的問題」；不得拆開重送>
```

- 次數與指令以 execution artifact 為準：workflow 跑完會把 `permission_denials` 的次數與指令寫進 job summary、PR 留言（或 commit comment），並上傳 execution artifact。報告裡先照實記下你在執行中看到的被拒指令（原文複製）；與 workflow 摘要不一致時，以 workflow 摘要為準。
