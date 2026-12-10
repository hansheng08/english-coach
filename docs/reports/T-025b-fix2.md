# T-025b-fix2 報告

## 完成摘要
- 只補測試，沒有改產品程式。針對 QA-53 的 20 筆未殺死突變（M7、M8、M22–26、M30、M34–42、M44、M45、M47）各補直接測試。
- `noon.test.ts`：TC-68（`plain_en` 詞數 4／26、換行、虛詞）、TC-69（`context_zh` 空、61 字、無漢字）、TC-70（干擾項 4 個、空干擾項、blocks 2／3／6／7 個、chunk 出現兩塊）。
- `enrich.test.ts`：TC-71（`enrichBatch` 的逾時與輸出上限、重複 `i`、未送出的 `i`、來源句與中文意思的標籤剝除）。
- `prepare-noon.test.ts`：TC-72（已有中文意思或 synonyms 的卡不被覆寫，只填空欄）。
- `prepare.test.ts`：TC-73（`PREGENERATE_TTS_TIMEOUT_MS` 為 8000）。
- 新增測試名稱都帶 `(AC-T25-45)` 與對應 TC；既有測試名稱與內容未動。

## 變更檔案
- `packages/domain/src/noon.test.ts`
- `supabase/functions/_shared/ai/enrich.test.ts`
- `supabase/functions/_shared/plan/prepare-noon.test.ts`
- `supabase/functions/_shared/plan/prepare.test.ts`
- `docs/reports/T-025b-fix2.md`

## 設計決定
- M38（`length >= 0`）依現行程式與原式等價：空字串過不了 `HAN.test`，所以任何輸入的結果都相同，測試無法殺死。我仍加了空字串與全空白的案例保護行為，並把這筆列在下面的待決問題。
- M25 的測試讓回應帶一個沒送出的 `i`；原式略過，突變式會對 `undefined` 取 `chunk` 而出錯。
- M30 只能直接斷言匯出的常數，因為假 TTS 不看逾時值。

## 未完成事項
- 沒有跑 `run-mutants`，所以 20 筆是否全被殺死尚未實測，只做了對照分析；正式結果以 CI 的突變為準。
- M38 無法殺死（見設計決定）。

## 需要人類決定的問題
- M38 是等價突變，請 QA 確認，並從突變清單移除或標記為等價。

## 權限被拒
- 次數：1 次
- 被擋的指令：
  - `Bash`：`grep -n "meaningZh\|synonyms\|describe(\|  it(" supabase/functions/_shared/plan/prepare-noon.test.ts | head -80; grep -n ...`（被 pushguard 擋下）
- 後續處理：改用內建 Grep／Read 工具，沒有拆開重送。
