# T-028c-fix1 報告

## 完成摘要
- 修 QA D-1：觸控寬度下，跟唸列變高（語音失敗、麥克風被拒）時，收錄卡不再蓋住它。
- 做法：`MorningPage.tsx` 在跟唸列是底部列且 `data-say-tall` 為真時，用 `ResizeObserver` 量跟唸列實際高度，寫成 `.layout` 的 CSS 自訂屬性 `--say-h`；離開該狀態或卸載時移除。
- `Morning.module.css` 的收錄卡 `bottom` 改為「原固定值」與「`--say-h` ＋ `--space-2`」取較大者。待播狀態沒有 `--say-h`，位置與修正前相同；電腦寬度沒有底部列，不受影響。
- `test/e2e/t028c.spec.ts` 新增一組 TC-5 測試（360、412、768 寬；語音失敗與麥克風被拒各一次）：反白詞彙、按「＋ 收錄」，用 `boundingBox` 確認收錄卡底緣不低於跟唸列頂端，且原因句可見、無水平捲軸。既有測試未動。
- 沒有新增畫面文字、AC、TC、依賴或契約。

## 變更檔案
- `apps/web/src/features/morning/Morning.module.css`
- `apps/web/src/features/morning/MorningPage.tsx`
- `test/e2e/t028c.spec.ts`
- `docs/reports/T-028c-fix1.md`

## 設計決定
- 用量測而不是固定加值：各寬度的原因句換行數不同，重疊量也不同。
- `--say-h` 只在 `sayTall` 時設定，所以待播狀態與修正前完全一樣。
- jsdom 沒有 `ResizeObserver`，程式先檢查它存在才用；單元測試不受影響。
- 沒有動 `SayBar.tsx`：用既有的 `[data-phase]` 找到跟唸列即可。

## 未完成事項
- 本機的 Playwright 瀏覽器沒有安裝（執行時回報找不到 chromium_headless_shell），所以 `t028c.spec.ts` 在這個環境無法跑，新測試與修正都沒有在真瀏覽器驗證。我沒有自行安裝。需要以 CI 的 E2E 結果為準。
- `pnpm check` 與 `pnpm check:ac` 在本機通過（check:ac 只對 E2E 專屬的 AC 回報「延到 PR 判定」）。

## 需要人類決定的問題
- 若 CI 的 E2E 顯示 768 寬或其他寬度的收錄卡仍與跟唸列重疊，請 QA 回報量到的像素，我會調整 `--space-2` 的間距。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：`pnpm e2e test/e2e/t028c.spec.ts 2>&1 | head -30`（pushguard 擋下 `head`）
- 後續處理：沒有拆開重送同一條指令；改用內建 Read／Grep 讀輸出檔來查看失敗原因（瀏覽器未安裝）。
