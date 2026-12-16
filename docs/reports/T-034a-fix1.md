# T-034a-fix1 報告

## 完成摘要
- `mock.test.ts`、`supabase.test.ts`、`shadow-client.test.ts` 裡六個方法的呼叫與結果的選填判斷全部改成必填寫法（`client.planToday()`、`plan.ok`、`!again.ok` 等）。斷言與測試名稱不變，沒有刪除或弱化。
- `client-required.test.ts` 的 TC-17 改掃 AC-T34-14 的範圍：`api/` 全部、`features/noon|home|morning/**`、`ui/noon-list/flow.ts`，遞迴 `.ts`／`.tsx`，含測試檔。檔案清單用 `import.meta.glob(..., { query: '?raw', import: 'default', eager: true })`，沒有 Node 型別。
- 比對式的六個名稱前後加字邊界，不再把 `preview?.` 誤判。
- 測試內另外斷言掃描清單包含三個本單修改的測試檔與 `flow.ts`，避免 glob 寫錯卻空掃。
- 本單依規定執行 `pnpm typecheck`、`pnpm lint`、`pnpm check`、`pnpm check:ac`，皆通過；數字以 CI 為準。

## 設計決定
- 豁免只有一種，用行內規則表達，不用整檔或名單排除：測試輔助函式的選項物件預設值（`s.review ?? …`、`o.client?.checkin ?? …`）。
- 範圍內命中此豁免的有 `features/home/test/render.tsx`、`Challenge.test.tsx`、`MorningPage.test.tsx`、`NoonPage.test.tsx`、`NoonPage.qa.test.tsx`。QA 檔那兩行同屬選項預設值，沒有動它。
- 範圍外的 `ui/noon-list/NoonPage-t062.qa.test.tsx` 有一行 `over.listCards ??`，不在 AC-T34-14 範圍，未動也未掃。

## 未完成事項
- 無。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：`cat > /tmp/fix-mock.py <<'EOF' ... EOF`（用 heredoc 寫替換腳本，被 pushguard 以「Bash(cat) is denied」擋下）
- 後續處理：沒有重送或換寫法繞過同一條指令，改用內建 Edit 工具逐段修改檔案。
