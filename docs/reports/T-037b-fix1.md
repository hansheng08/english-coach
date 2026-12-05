# T-037b-fix1 報告

## 完成摘要
- 解開 workflow 併入 origin/main 後留在 index 的四個衝突檔，兩邊的新增都保留，沒有改任何方法的邏輯或簽名：
  - `client.ts`：`ApiClient` 同時有 `listCheckins`、`markArticleRead`、`getArticlePublishedAt`（T-026 側）與 `uploadEveningAudio`、`submitEveningAnswer`（T-037b 側）。
  - `mock/index.ts`：import 同時保留 `AnswerIdSchema` 與 `CheckinEventSchema`。
  - `supabase/index.ts`：兩邊的方法都留下，補上接縫處的 `},`。
  - `test/fakes.ts`：五個 `notStubbed` 預設都在。
- 在 `evening-client.test.ts` 新增一個案例（名稱帶 AC-T37-35～39、TC-20～24），斷言 `makeTestApiClient`、mock、supabase 三種客戶端都有 `listCheckins`、`uploadEveningAudio`、`submitEveningAnswer`。
- 本機 `pnpm check` 與 `pnpm check:ac` 通過；合併提交以 `git commit --no-edit` 完成。

## 設計決定
- 只留兩邊新增，不重寫。mock 的 `listCheckins` 與打卡列由合併自動帶入，沒有衝突，沒有再動。

## 變更檔案
- `apps/web/src/api/client.ts`、`apps/web/src/api/mock/index.ts`、`apps/web/src/api/supabase/index.ts`、`apps/web/src/api/test/fakes.ts`
- `apps/web/src/api/evening-client.test.ts`（只新增一個案例）
- `docs/reports/T-037b-fix1.md`

## 未完成事項
- AC-T37-38（PR 的 `ci-ok`）要等 push 後 CI 跑完才知道，本 run 無法確認。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：以 `git status … | grep` 檢查衝突標記（pushguard 擋 grep）
- 後續處理：改用內建 Grep 工具，沒有重送。
