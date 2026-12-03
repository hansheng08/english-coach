# T-061a-fix1 報告

## 完成摘要
- 在 `task/T-061a`（head `8948e7e`，最新為 QA 更新探針的 commit）上補齊 AC-T61-18／TC-27，鎖住前端 ready 計畫的 `noonFallbackReason`。
- `session.test.ts`：`makePlan` 預設為 `null`、帶 `'no_consent'` 得該值、帶 `null` 仍為 `null`。
- `mock.test.ts`：mock 預設中午 ready 計畫帶 `noonFallbackReason` 鍵、值為 `null`，且通過 `DailyPlanSchema`。
- 本機 `pnpm check` 已通過（QA 已先更新三個探針）。

## 變更檔案
- `apps/web/src/features/noon/session.test.ts`（新增一條測試）
- `apps/web/src/api/mock/mock.test.ts`（新增一條測試，並在既有 contracts import 加入 `DailyPlanSchema`）
- `docs/reports/T-061a-fix1.md`

## 設計決定
- 兩條測試各放在最貼近的既有 `describe`；沒有新增輔助函式，沒有改產品程式或既有測試。
- `DailyPlanSchema` 是 `import` 行的唯一改動，屬測試檔內的 import 範圍。

## 未完成事項
- 無。回合數遠低於預算。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：0 次
- 被擋的指令：無
- 後續處理：無
