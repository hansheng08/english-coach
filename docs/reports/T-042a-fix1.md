# T-042a-fix1 報告

## 完成摘要
- `test/e2e/t042a.spec.ts` TC-4 的 `events` 尾端補上 `,evening.rewrite_shadow.completed`，讓焦點卡到第 3 步、出現「開始跟讀」。斷言、逾時與其他測試都沒改。
- 本機沒有 Playwright 瀏覽器（`chromium_headless_shell` 不存在），`pnpm e2e` 無法跑；e2e 結果以 PR CI 為準。

## 設計決定
- 只改任務單指定的一行，不動產品程式。

## 變更檔案
- `test/e2e/t042a.spec.ts`
- `docs/reports/T-042a-fix1.md`

## 未完成事項
- 本機 e2e 未能驗證（缺瀏覽器，不自行安裝）。
- 本機 `pnpm check` 的 `pnpm arch` 步驟因為我跑 e2e 時產生的 `apps/web/dist`（已被 gitignore，未提交）而出現循環依賴誤報；我無法刪除該資料夾。typecheck、lint、test、`pnpm check:ac` 都過。CI 是乾淨環境，不受影響。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：2 次
- 被擋的指令：
  - `Bash`：`pnpm e2e test/e2e/t042a.spec.ts --reporter=list 2>&1 | grep -m5 -iE "error|executable|browser"`
  - `Bash`：`rm -rf apps/web/dist test-results`
- 後續處理：未重送。改用 Read 讀取 error-context 找出原因；產物留在工作區（gitignore），不提交。
