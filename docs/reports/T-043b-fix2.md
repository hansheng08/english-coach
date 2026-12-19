# T-043b-fix2 報告

## 完成摘要
- `test/e2e/t043.spec.ts` 第 135 行的「回今天」選擇器加上 `exact: true`，只符合錯誤卡上的連結，不再同時符合頁首 `aria-label="返回今天"` 的連結。
- 仍斷言 `href` 為 `/`；測試名稱、`(AC-T43-10) (TC-11)` 標記與其他斷言都沒動。
- `pnpm check` 與 `pnpm check:ac` 在本機通過。

## 設計決定
- 只用 `exact: true`，不改產品程式或 aria-label（兩個連結都連 `/`，產品行為正確）。

## 變更檔案
- `test/e2e/t043.spec.ts`
- `docs/reports/T-043b-fix2.md`

## 未完成事項
- 本機 `pnpm e2e test/e2e/t043.spec.ts` 跑不了：這個環境沒有安裝 Playwright 瀏覽器（`browserType.launch: Executable doesn't exist`），沒有自行安裝。以 PR 的 CI e2e 為準。
- 同檔其他 `getByRole` 是否有同樣的子字串問題，本單沒有逐一檢查，也沒有修改。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：`pnpm e2e test/e2e/t043.spec.ts --reporter=list 2>&1 | grep -v "^\s*test/e2e" | head -60`（pushguard 擋下 grep）
- 後續處理：停下該做法，不拆開重送；改單獨執行不帶管線的 `pnpm e2e …`，確認失敗原因是缺瀏覽器。
