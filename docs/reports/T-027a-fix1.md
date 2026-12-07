# T-027a-fix1 報告

## 完成摘要
- `POST /cards` 在 `CreateCardRequestSchema.safeParse` 成功後，對有值的 `exampleEn`、`synonyms`、`meaningZh` 呼叫 domain 的 `checkExampleEn`／`checkSynonyms`／`checkMeaningZh`（傳入同一請求的 `chunk`）。失敗回 `validation`（HTTP 400），`issues[].path` 為請求欄位名；通過則把 trim 後的值交給 `createCard`。省略的欄位不呼叫檢查。（AC-T27-17）
- `text-rules.ts` 移除 `chunkKey` 與 `detectChunkHits`，E1「含 chunk」與 S1「不等於 chunk、不重複」改用檔內部的簡單正規化（`toLowerCase`、`trim`、連續空白壓成一個）。（AC-T27-18）
- 新增 TC-14～TC-17 對應測試；`pnpm check` 與 `pnpm check:ac` 在本機通過。

## 變更檔案
- `supabase/functions/api/cards.ts`
- `supabase/functions/api/cards.test.ts`（只新增 TC-14～16）
- `packages/domain/src/text-rules.ts`
- `packages/domain/src/text-rules.test.ts`（新增 TC-17）
- `docs/reports/T-027a-fix1.md`

## 設計決定
- domain 檢查函式回傳的 issue path 是 `example_en`／`meaning_zh`，與請求欄位名不同。函式簽章不改，由 handler 把 path 換成請求欄位名。
- E1 在正規化後做子字串比對，並要求前後不是字母、數字或撇號，避免 `overtake ownership` 被當成含 `take ownership`。連字號不折疊，所以 `take-ownership` 不算含 chunk。
- 依任務單准許，TC-2 中 `['Take-Ownership','own it']` 對 `take ownership` 的預期由失敗改為通過，其餘既有測試名稱與預期不變。
- TC-17 的「檔案不含 `chunkKey`」，domain 套件沒有 node 型別，不能讀檔。測試改為檢查 `checkExampleEn`／`checkSynonyms` 的函式原始碼不含 `chunkKey`、`detectChunkHits`。

## 未完成事項
- 無。

## 需要人類決定的問題
- 無。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：用 `cat` 寫入暫存腳本（內含 python 編輯 text-rules 的指令；被 pushguard 的 deny list 擋下）
- 後續處理：不重送，改用 Edit 工具完成同樣的修改。
