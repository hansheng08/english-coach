# T-040b-fix1 報告

## 完成摘要
- 在 `test/e2e/t040b.spec.ts` 刪除 TC-11 裡的 `getByText('新卡 12')` 斷言（手機寬度不會出現）。總數 27 與第 16、17 張的斷言保留，沒有改其他斷言、逾時或 skip。
- 本機 `pnpm check` 跑完，Vitest 全數通過。
- 本機 `pnpm e2e test/e2e/t040b.spec.ts --reporter=list` 結束時回報 `ELIFECYCLE` 失敗（exit code 1），輸出尾端列出 TC-11（`t040b.spec.ts:158`）。我沒有看到失敗原因，所以不能確認 TC-11 已轉綠。

## 設計決定
- 只刪一行，沒有動產品程式、契約或其他測試。

## 變更檔案
- `test/e2e/t040b.spec.ts`（刪第 172 行）
- `docs/reports/T-040b-fix1.md`（新增）

## 未完成事項
- 刪除後本機 e2e 仍失敗，原因未查明。我想用 `head` 看完整失敗訊息，被 hook 擋下，依規定沒有換寫法重送。
- 請以 PR 的 CI e2e 與 taskcheck 結果為準；若 TC-11 仍紅，要看完整失敗訊息，再判斷是測試還是產品問題。

## 需要人類決定的問題
- 若 CI 上 TC-11 仍紅，請 QA 或人類查看失敗訊息。QA 先前以 `--repeat-each=5 --retries=0` 跑過 5 次都通過，本機結果可能是環境差異，但這只是推測，未驗證。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：`pnpm e2e test/e2e/t040b.spec.ts:158 --reporter=list 2>&1 | head -n 60`
- 後續處理：停下該做法，沒有重送；記入「未完成事項」。
