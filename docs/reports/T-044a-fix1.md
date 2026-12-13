# T-044a-fix1 報告

## 完成摘要
- D-1：兩個來源都失敗時，`StatsRail` 的失敗列所在的 section 加上單欄 class（`railSingle`），小於 900px 也跨滿整個統計區塊；成功、載入中、只失敗一半的畫面與 900px 以上的版面不變。
- O-1：`StatsRail` 改用 `useSyncExternalStore` 訂閱 `online`、`offline`，失敗列顯示中網路狀態變化時第二句即時更新；三處讀 `navigator.onLine` 都改讀同一個值。
- mock 新增 `?stats=failed`：`listCheckinsBetween` 與 `countCardsByState` 都回 `db_failed`，沒有此參數時行為不變。
- 新增測試：TC-28 單元（失敗後斷線再連線）、mock 的 `?stats=failed` 一條、TC-12 E2E（360、412、768 寬）。既有測試未改。

## 變更檔案
- `apps/web/src/features/home/StatsRail.tsx`、`StatsRail.module.css`、`StatsRail.test.tsx`
- `apps/web/src/api/mock/index.ts`、`mock.test.ts`
- `test/e2e/t044a.spec.ts`
- `docs/reports/T-044a-fix1.md`

## 設計決定
- 只加一個單欄 class，不動 `.rail` 本身，避免影響其他畫面。
- 網路狀態只在元件內訂閱，不新增共用 hook，因為只有這個元件用到。

## 未完成事項
- 本機沒有 Playwright 瀏覽器，TC-12 的 E2E 沒能在本機跑，需由 CI 驗證。`pnpm check` 與 `pnpm check:ac` 在本機通過。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：0 次
- 被擋的指令：無
- 後續處理：無。`pnpm e2e` 因瀏覽器未安裝而失敗，我沒有自行安裝瀏覽器。
