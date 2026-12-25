# ADR-025：daily_plan 的 LLM 呼叫與新聞驗收規則修訂（T-070 前置）
- 狀態：**提議**（隨 ARCHITECTURE v1.34 的 [G2] PR；Hansheng Merge 即核准）｜日期：2026-12-25｜提出：Architect
- 相關：PRD AC-02、AC-03；ARCHITECTURE v1.34 §4、§4.7、§4.14、§4.22.11、§5.4.3、§5.8.1、§6 第 7 點、§11.3、§14；ADR-006、ADR-012 決定 4、ADR-013 決定 3～5、ADR-019 決定 2；TASKS T-070
- 來源：H-13 正式環境實測發現 `daily_plan` 回 `invalid_response`；Hansheng 2026-12-25 21:55（台北）決定分類固定用 `gemini-3.5-flash-lite`，並授權開單修正（幕僚長轉達）。

## 背景
H-13 的兩個實證根因：
1. 第 2 步新聞分類在設定選 `gemini-3.8-flash` 時，送 `maxOutputTokens: 64`、不送 `thinkingConfig`，回 HTTP 200、`finishReason: "MAX_TOKENS"`、`thoughtsTokenCount: 61`、輸出 0 字元，最後變成 `invalid_response`。同一請求改用 `gemini-3.5-flash-lite` 實測 0.46 秒通過。
2. 第 3 步改寫用 `gemini-3.5-flash-lite`，2.26 秒回合法 JSON（7 句、` / ` 斷句正確、5 個合法詞組），但全文 150 字，被 T2 的 250～300 字拒收。

另外交辦要求：詞組允許含數字（例如 `5G network`、`H200 chip`）、放寬 S3 斷句斜線檢查、處理 `gemini-3.8-flash` 的思考 token。

## 實測（2026-12-25 約 22:10 台北，REST `v1beta`，`gemini-3.8-flash:generateContent`）
當天這個金鑰對 `gemini-3.8-flash` 的免費層每日請求額度已用完（HTTP 429，`generate_content_free_tier_requests`，每日上限 20），約 17.8 小時後才重置。大多數請求回 429。但有一個 `thinkingBudget: 256` 的請求在約 151 秒後回 200（見下表第 6 列）；另有兩個請求等了約 270 秒仍沒有收到任何 HTTP 狀態（記為 000）。不送 `thinkingConfig` 的預設情況今天沒有成功回應，所以預設的 `thoughtsTokenCount` 仍只能引用 H-13 的 61。

觀察到請求內容的檢查發生在額度檢查之前：格式錯誤的請求回 400，不會回 429。
- `thinkingLevel: "BOGUS"` → 400 `Invalid value at 'generation_config.thinking_config.thinking_level'`
- `thinkingConfig` 內放未知欄位 `foo` → 400 `Unknown name "foo"`

因此「通過檢查但回 429」可以當作「這個值格式上被接受」，但**不能證明模型真的支援**。

| # | `thinkingConfig` | HTTP | 判讀 |
|---|---|---|---|
| 1 | 不送 | 429 | 額度用完，沒有生成 |
| 2 | `{"thinkingLevel":"LOW"}` | 429；另一次 000（約 270 秒無回應） | 格式被接受；模型是否支援、思考量多少：**未驗證** |
| 3 | `{"thinkingLevel":"low"}` | 429 | 小寫也通過格式檢查 |
| 4 | `{"thinkingLevel":"MINIMAL"}` | 400 | `Thinking level MINIMAL is not supported for this model.`（與 A-003 相同） |
| 5 | `{"thinkingBudget":0}` | 429；另一次 503 high demand | 格式被接受；是否真的關閉思考：**未驗證** |
| 6 | `{"thinkingBudget":256}` | 429；另一次 000；另一次 **200**（151.4 秒） | 200 那次：`finishReason: "STOP"`，輸出 `{"category": "Technology"}`，`promptTokenCount: 36`、`candidatesTokenCount: 6`、`totalTokenCount: 42`，**沒有 `thoughtsTokenCount`**。`maxOutputTokens: 64`。模型接受 `thinkingBudget: 256`；這次沒有回報思考 token。只有 1 次成功樣本 |
| 7 | `{"thinkingBudget":-1}` | 429 | 負數沒有在格式檢查被擋；意義**不確定** |

`GET /v1beta/models/{model}`（不計入生成額度）：`gemini-3.8-flash`、`gemini-3.5-flash-lite`、`gemini-3.1-flash-lite` 的 `outputTokenLimit` 都是 65,536，三者都標 `thinking: true`。

既有證據：A-003 已實測 `gemini-3.8-flash` 送 `minimal` 回 400；A-003 記錄兩個 flash-lite 不送 `thinkingConfig` 時回應沒有 `thoughtsTokenCount`。H-13 記錄 `gemini-3.8-flash` 不送 `thinkingConfig` 時 `thoughtsTokenCount: 61`。`gemini-3.8-flash` 預設思考等級是 `medium` 仍沿用 ADR-012 的**未驗證**。

## 呼叫端盤點（`origin/main` `bdc4b43`，`supabase/functions/`）
所有 LLM 呼叫都不送 `thinkingConfig`（`_shared/providers/gemini/transport.ts` 的 `buildBody` 只送 `maxOutputTokens`，`generate` 另加 `responseMimeType`）。模型除診斷外都是 `settings.llm.model`，可以是三個 `LLM_MODEL_IDS` 之一，包含 `gemini-3.8-flash`。

| 呼叫端 | 檔案 | 模型（現況） | `maxOutputTokens`（現況） | `timeoutMs` | `maxOutputTokens`（v1.34） |
|---|---|---|---|---|---|
| 新聞分類（第 2 步） | `_shared/news/rewrite.ts` `createCategoryJudge` | `settings.llm.model` | 64 | 8,000 | 64（不變）；模型固定 `gemini-3.5-flash-lite` |
| 新聞改寫（第 3 步） | `_shared/news/rewrite.ts` `rewriteArticle` | `settings.llm.model` | 2,048 | 30,000 | 8,192 |
| lookup | `_shared/ai/lookup.ts` | `settings.llm.model` | 128 | 5,000 | 2,048 |
| enrich 單張 | `_shared/ai/enrich.ts` | `settings.llm.model` | 512 | 8,000 | 4,096 |
| enrich 批次（daily-prep） | `_shared/ai/enrich.ts` | `settings.llm.model` | 4,096 | 20,000 | 8,192 |
| generate 串流 | `_shared/ai/generate-card.ts` | `settings.llm.model` | 512 | 8,000 | 4,096 |
| diagnose | `_shared/ai/diagnose.ts` | `settings.llm.diagnose_model ?? settings.llm.model` | 4,096 | 25,000 | 8,192 |
| resume questions | `_shared/ai/resume-questions.ts` | `settings.llm.model` | 4,096 | 45,000 | 8,192 |
| 中午素材 | `_shared/plan/noon-material.ts` | `settings.llm.model` | 8,192 | 30,000 | 16,384 |

TTS（`gemini-3.8-flash-tts`）與 STT 不是這裡的 LLM `generate`／`stream` 呼叫，不在本表。

結論：`enrich.ts`（單張 512、批次 4,096）、`generate-card.ts`（512）、`lookup.ts`（128）、`resume-questions.ts`（4,096）都可能用到 `gemini-3.8-flash`，上限越小越容易被思考 token 吃掉。lookup 的 128 和分類的 64 屬於同一量級，風險最高。

## 決定
1. **新聞分類固定用 `gemini-3.5-flash-lite`**（Hansheng 2026-12-25 21:55 決定）。供應商仍是 registry 解析出的 LLM 供應商；只固定模型。設定頁選的模型仍用於第 3 步改寫、中午素材與 enrich 批次、晚上診斷回饋（診斷用 `diagnose_model ?? model`）及其他 LLM 呼叫。分類的 `maxOutputTokens: 64` 與 `timeoutMs` 不變：模型固定為 flash-lite 後，H-13 實測可穩定通過。
2. **改寫字數驗收改為 150～400 字（含兩端）**。`NEWS_REWRITE_MIN_WORDS = 150`、`NEWS_REWRITE_MAX_WORDS = 400`。prompt 仍請 AI 寫 250～300 字，不改 prompt。
3. **詞組允許數字，三處用同一條規則**：每個字只含 `[A-Za-z0-9'-]`，而且**每個字至少 1 個 ASCII 字母**。
   - `ChunkTextSchema`（K1，§4.7）：以 `split(' ')` 切字，每個字符合 `/^[A-Za-z0-9'-]+$/` 且符合 `/[A-Za-z]/`。
   - 新聞 C2：2～6 個字，符合 `^[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*(?: [A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*)*$`，且每個字至少 1 個 `[A-Za-z]`。C2 仍是 K1 的子集（C2 不允許 `'`、`-` 在字頭尾或相連）。
   - `toChunkText`（§4.22.11）：第 5 步的允許字元改為 `[A-Za-z0-9'-]`；**含數字但沒有字母的字（例如 `3`、`2026`）→ 回 `null`**，維持既有向量 `3 times` → `null`；只由 `'`、`-` 組成的字照舊丟掉。
   - 結果：`5G network`、`H200 chip` 三處都通過；`2026`、`100 200`、`3 times` 都不通過。新聞詞組收錄成卡片時會經過 `toChunkText` 與 `POST /cards` 的 `ChunkTextSchema`，三處一致才不會出現「新聞上有、收錄卻失敗」。
   - `card_chunk_key` 的 SQL 已保留 `a-z0-9`，不用改 migration。
4. **S3 放寬**：拿掉「每一句 w ≥ 6 就要至少 1 個 `/`」，改成「**全篇**至少 1 個單獨的 `/` token」；「亂切太碎」的上限由 ⌊w ÷ 3⌋ 放寬為 ⌊w ÷ 2⌋。S2（`/` 只能是單獨 token、不在句首尾、不連續）不變。
   - 理由：原本逐句要求，只要有一句 6 字以上沒標就整篇拒收，容易誤殺；改成全篇檢查仍擋得住「完全不標」。上限放寬後，平均每 2 個字一個斷點以內都接受，每字都切仍會被擋。
   - 這個門檻沒有用正式環境的失敗樣本驗證，**未驗證**。
5. **思考 token：不送 `thinkingConfig`，改為提高每個可能用到 `gemini-3.8-flash` 的呼叫的 `maxOutputTokens`**（數字見上表）。
   - 維持 ADR-012 決定 4 的「adapter 不送 `thinkingConfig`、`LlmRequest` 不加欄位」。
   - 不採用送 `thinkingLevel: "LOW"` 或 `thinkingBudget`：`thinkingBudget: 256` 已有 1 次 200，且沒有回報思考 token，但該次回應花了 151.4 秒，遠超過分類的 8 秒與其他呼叫的逾時；`LOW` 與 `thinkingBudget: 0` 是否支援仍**未驗證**；而且 `thinkingConfig` 是否被兩個 flash-lite 接受**未驗證**，送錯會直接 400。`MINIMAL` 已實測回 400。
   - `maxOutputTokens` 是上限，不是用量；調高本身不會增加 token 用量（模型不會因為上限變高就多想，**未驗證**，但上限只限制最大值）。三個模型的輸出上限都是 65,536，16,384 在範圍內。
   - 新上限是否足以容納 `gemini-3.8-flash` 的思考加上輸出：**未驗證**。若 T-070 之後仍出現 `MAX_TOKENS`，再依實際 `thoughtsTokenCount` 調整，或重新評估 `thinkingConfig`。
   - `timeoutMs` 全部不變。思考變多可能讓回應變慢而逾時，**未驗證**。

## 對其他文件
- ADR-012 決定 4、ADR-013 決定 3～5、ADR-019 決定 2：各加一段修訂註記指向本 ADR。
- ADR-006 仍寫「改寫成 250～300 字」。驗收範圍已放寬，但 prompt 仍要求 250～300 字，所以不算矛盾；本次不改 ADR-006。
- PRD AC-02 寫「由 AI 依原文改寫成 250～300 字」。若 PM 認為 AC-02 指的是驗收範圍，需由 PM 改為 150～400（prompt 目標仍是 250～300）。Architect 不改 PRD。

## 風險
- `gemini-3.8-flash` 的思考量今天沒量到；新上限是否足夠**未驗證**。
- 放寬字數、S3、詞組字元後，品質較差的改寫也可能通過；換來的是減少誤殺造成的 `invalid_response` 與舊文章降級。
- S3 改為全篇至少 1 個 `/`，若模型完全不標斷句仍會被擋，這是刻意保留的防呆。
- 既有測試會受影響：`packages/contracts/src/news.test.ts` TC-6、`news.qa.test.ts` QA-4 的 S3 預期、T2 的 249／250／300／301 邊界、`card.test.ts` 的 `ChunkTextSchema`、`toChunkText` 向量、`docs/qa/mutants/T-023.json`。由 T-070 一併更新；QA 擁有的測試由 QA 處理。

## 後果
- 不新增資料表、欄位、約束、migration 或端點；不改 HTTP 形狀；不改 `LlmRequest`。
- 改的是模型選擇（只限分類）、輸出上限常數、三處詞組字元規則、T2 與 S3 驗收規則。因為改了驗收規則與 LLM 呼叫契約，走 G2。
