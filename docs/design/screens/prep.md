# 素材沒備好（D-005，D2b 第 1 批）｜AC-01、ARCH §6 第 5 點、§11.2
原型：`home-prep-pending.html`（準備中，早上示範；本頁假設中午名單已凍結）、`home-prep-failed.html`（計畫沒備好，早上示範，名單已凍結，有「中午仍可做」）、`home-prep-failed-evening.html`（計畫沒備好，晚上示範，名單已凍結）、`home-prep-failed-noon-missing.html`（計畫沒備好，早上示範，中午名單也沒凍結，沒有「中午仍可做」）、`home-prep-failed-evening-noon-missing.html`（同上，晚上示範）、`index-noon-list-failed.html`／`index-noon-list-retrying.html`／`index-noon-list-pending.html`（中午名單沒凍結的三態，見 §2）、`news-fallback.html`（改用舊文章，只在閱讀頁註明）。截圖：`shots/{home-prep-pending,home-prep-failed,home-prep-failed-evening,home-prep-failed-noon-missing,home-prep-failed-evening-noon-missing,index-noon-list-*}-*`。
依據：PRD AC-01（05:00 備好；當天抓不到新聞時用最近一篇未讀文章並註明）；ARCHITECTURE §1（05:00 `daily-prep`，排程失敗時 App 第一次開啟呼叫冪等的 `POST /plan/today` 補做）、§5.0.4 錯誤碼對照表 `plan_not_ready`（「今天的素材沒備好。」＋「重試」，字卡複習照常）、§6 第 5 點降級模式、§11.2 備援順序第 4 步（連舊文章都沒有 → `daily_plan.status=failed`，首頁顯示原因與重試）；**ARCH v1.11 §5.9.1～§5.9.2**（D2b 第 2 批對齊：「準備中」存在、自動輪詢 180 秒、`daily_plan.failure` 與原因句分支）；**ARCH v1.22 §4.14.6、§5.9.1 中午段、§5.9.2 `step = 'noon'`**（#201，merge `0fb6919`：計畫 failed 時中午名單可獨立凍結；`POST /noon/today`；開中午頁不自動重算）。簡化版原因欄 `noonFallbackReason` 依已合併的 ARCH v1.23（PR #206，merge `5d42c3e`），對表見 `noon.md` §0b。

## 1. 三種狀態
| 狀態 | 什麼時候 | 焦點卡 | 時段清單 |
|---|---|---|---|
| 準備中 | §5.9.1：`POST /plan/today` 回 `{status:'pending'}`（05:00 排程或另一台裝置正在備料），或自己的 `POST /plan/today` 還沒回來（自己正在備料） | 小標跟目前 `slotAt`（早上「早上 · 07:30」、中午「中午 · 12:30」、晚上「今晚 · 21:00」；時間隨設定，**不寫死「早上 · 07:30」**）＋右側呼吸點「準備中」；標題「今天的素材還在準備」；說明「每天 05:00 自動備料。今天的新聞、跟讀句和今晚題目還沒好，好了這裡會換成第一步。」「中午的字卡複習不需要今天的素材。」**只在中午名單已凍結時才寫**；名單還沒凍結或仍在計算時不要寫這句。狀態列（`role="status"`）「會自動再檢查（每 5 秒一次，最多等 3 分鐘）；還沒好就顯示原因和『重試』。」（D2b 第 2 批：拿掉批次 1 的「重新檢查」按鈕，因為 §5.9.1 定了自動輪詢） | 早上兩步、晚上三步用「等待」點（斜紋圓）＋灰字，不能點（用字見 §3）；中午一步**任何 `slotAt` 都要可點**：名單已凍結→進入複習；還沒凍結→連到「中午的字卡沒備好」卡（或計算中時連到準備中頁），不能是點了沒反應；「隨時可用」面板照常顯示 |
| 沒備好（計畫） | §5.9.1：收到 `failed` 後前端自動再呼叫 1 次 `POST /plan/today`，還是 `failed`；或「準備中」等超過 180 秒。`slotAt` 為早上或晚上時，顯示「今天的素材沒備好」卡（PM 2026-12-02 C，本單收窄：中午時段且名單沒凍結時改用 §2 的中午卡）。`failed` 回傳內容見下方 Architect 回覆。 | 小標跟目前 `slotAt`（同上，不寫死「早上 · 07:30」）＋右側「已自動重試 1 次」；標題「今天的素材沒備好」；「原因」框（`role="alert"`）放 `planFailureMessage(failure)` 的一句話（§5.9.2，這是**計畫**的 `failure`）；「中午的字卡複習不需要今天的素材，照常可以做。」**只在中午名單已凍結時才寫**（`home-prep-failed.html`）；名單沒凍結則不要寫（`home-prep-failed-noon-missing.html`）；金色按鈕「重試」（只重試計畫：`POST /plan/today`，不是 `POST /noon/today`） | 早上／晚上同上；中午一步在名單已凍結時進入複習，還沒凍結時可點並連到 `index-noon-list-failed.html`（`home-prep-failed-noon-missing.html`） |
| 改用舊文章 | 今天三類都沒有新文章，`daily-prep` 改用最近一篇未讀文章（AC-01）。`fallbackReason` 只在計畫**已就緒**且改用舊文章時出現，不會出現在 `failed` 回傳裡（Architect 回覆 2026-12-02）。 | 首頁不變（正常的第一步）；不在首頁放改用舊文章的原因 | — 早上閱讀頁類別列下方加說明框：**今天沒有新文章，這是 11/24 的文章**　AI、軟體工程、半導體產業三類今天都沒有新文章，改用最近一篇還沒讀過的文章。（`news-fallback.html`） |

- 「準備中」：收到 `pending` 後每 5 秒再呼叫一次 `POST /plan/today`，最多等到第一次 `pending` 之後 180 秒（§5.9.1）；好了 → 焦點卡換成正常第一步；超過 → 「沒備好」。
- 「重試」（計畫沒備好卡）呼叫 `POST /plan/today`（冪等）。等待回應時按鈕改「重試中…」、disabled、`aria-busy="true"`；成功 → 焦點卡換回正常第一步；回 `pending` → 回到「準備中」；仍失敗 → 停在「沒備好」，原因更新。這顆按鈕**不要**拿來重算中午名單（中午的「重試」只出現在 §2 那張卡，且 `retry: true`）。
- 「原因」文字（§5.9.2，前端 `error-messages.ts` 的 `planFailureMessage(failure)`；文字由 PM／Designer 寫，Architect 只定欄位）：
  | `failure.error.kind` | 用到的欄位 | 原因句 |
  |---|---|---|
  | `news_unavailable` | — | 「AI、軟體工程、半導體產業三類都沒有新文章，也沒有還沒讀過的舊文章。」（ARCH 例句省略三類名稱；Designer 保留類別名，較具體） |
  | `timeout` | `error.provider`（顯示名稱 §5.9.4）、`timeout_sec` | 「Gemini 超過 60 秒沒有回應。」（秒數來自 `timeout_sec`，不寫死） |
  | 其他供應商錯誤（`quota_exhausted`、`rate_limited`、`unavailable`、`not_configured`…） | `error.kind`、`error.provider`、`error.retryAfterSec` | 照 `errors.md` §2 的範本；沒有 `retryAfterSec` 時照 `errors.md` §3 |
  | `db_failed` | `error.kind` | 「伺服器暫時存不了資料。」（與 ARCH §5.0.4、§5.9.2 及 `noon.md` §0b 一致；TechLead 決定 T-062 `planFailureMessage` 用 ARCH 文字） |
  | `internal` 等其他 | `error.kind` | 「發生未預期的錯誤。」 |
  - `failure.step`（news、rewrite、cards、save、internal）不顯示給使用者，只用在紀錄與除錯。
- 晚上的「今晚題目」在 `daily_plan` 裡，所以素材沒備好時晚上第一步也在等待。計畫 failed 時回傳沒有 `tonightQuestion`（Architect 回覆 2026-12-02）；焦點卡用同一張「沒備好」卡，小標改為「今晚 · {evening 開始時間}」。
- 計畫失敗時，**若中午名單已凍結**，複習仍可做（PM 2026-12-02 補充；資料來源已由 ARCH v1.22 §4.14.6 定為 `POST /noon/today` 的 `ready`＋`cardIds`／`noonItems`）。依 AC-07 先排到期舊卡、再從種子庫補新卡；N 可能小於 25，文案用「今天只有 N 張」；0 張依 AC-26（0 張也要凍結）。計畫沒備好卡上的「中午仍可做」那句只在名單已凍結時保留。05:00 連名單都沒建成時，見 §2。
- 首頁的「連續」與「Mastered」不受影響，照常顯示。
- 「準備中」的呼吸點在 `prefers-reduced-motion: reduce` 時不動。
- 新元件：`.dot.wait`（等待點：斜紋圓，和「未開始」空心圓、「完成」實心勾用形狀區分）、`.hero .why`（焦點卡上的原因框）、`.note-soft`（一般頁面上的說明框，`sunken` 底）。

## 2. 中午名單沒備好（ARCH v1.22 §4.14.6、§5.9.1）

這和上一節的「今天的素材沒備好」是兩張卡、兩個端點。中午頁（以及 `slotAt` 為中午時的首頁焦點）在 `/plan/today` 回 `failed` 之後改問 `POST /noon/today`（檢查：`retry` 省略或 `false`，本體 `{}` 即可，§5.1.1）。**開啟中午不會自動重算**；只有按「重試」才送 `retry: true`。

| 狀態 | 什麼時候 | 焦點卡 | 時段清單 |
|---|---|---|---|
| 沒備好（中午名單） | 檢查回 `failed`；或輪詢超過 180 秒仍 `pending`；或重試請求 170 秒沒有回應 | 小標跟目前 `slotAt`（中午時「中午 · 12:30」，不寫死）；標題「中午的字卡沒備好」；「原因」框放 `planFailureMessage(failure)`，`failure` 來自中午端點（不是計畫的新聞／改寫原因）。`plan_not_ready` ＋ `step = 'noon'` 用「中午的字卡名單還沒備好。」（§5.9.2 允許中午專用句）；其他 kind 沿用 §1 分支表。不寫「中午仍可做」。金色按鈕「重試」 | 早上／晚上若計畫也 failed，維持等待點；中午一步等待點、meta「中午的字卡還沒備好」，**加上**蓋到 `index-noon-list-failed.html` 的連結（不能是點了沒反應；`slotAt` 為中午時連到本頁） |
| 重試中（請求還沒回來） | 使用者剛按「重試」 | 小標同上＋呼吸點「準備中」；標題「中午的字卡還在準備」；狀態列「正在重算中午的字卡名單，好了會自動開始。最多等 170 秒；逾時會再顯示原因和『重試』。」按鈕改「重試中…」、disabled、`aria-busy="true"`。區塊 `aria-busy="true"` | 中午一步等待點、meta「中午的字卡還在準備」，可點並連到本頁（`index-noon-list-retrying.html`） |
| 準備中（輪詢） | 檢查或重試回 `pending`（計畫備料中，或有人正在算名單）；**第一次檢查的請求還沒回來（前端 `checking`）也算同一態**，同一張卡、同一句狀態列，不另寫「檢查中」字樣（已決定，PM 2026-12-05 15:02） | 同上標題與呼吸點；無主按鈕；狀態列「會自動再檢查（每 3 秒一次，最多等 3 分鐘）；還沒好就顯示原因和『重試』。」每 3 秒送一次檢查（**一律 `retry: false`**），最多 180 秒。回 `ready`→進作答；回 `failed` 或逾時→回到沒備好。輪詢本身不會觸發重算 | 中午一步等待點、meta「中午的字卡還在準備」，可點並連到 `index-noon-list-pending.html`；不要在輪詢中放「重試」 |

- 中午「重試」只出現在「中午的字卡沒備好」這張卡。名單一凍結（`ready`，含簡化版、N＜25、0 張）就不要再放這顆按鈕（已決定，PM 2026-12-02 19:42；凍結是單向的，§4.14.6）。沒有重試次數上限：重試仍失敗就回到沒備好，原因換成這次新的 `failure`。早上／晚上焦點卡上的中午時段列，在名單沒凍結時要連到這張沒備好卡，不能是點了沒反應。
- 原因是中午名單為什麼沒備好。會出現的多是 `step = 'noon'` ＋ `plan_not_ready`（伺服器合成，或計畫路徑拿不到租約）、或 `step = 'cards'`／`'save'` 的 `db_failed`／`internal`（§4.14.6 錯誤表）。`paid_not_allowed`、`resolve` 失敗、LLM 整批失敗、讀設定或取用量失敗**不是**中午失敗，會走沒有 LLM 的路徑並凍結，見 `noon.md` 簡化版一句。
- 正常情況下 05:00 的 `daily-prep` 會先跑 `prepareNoon`，開頁前名單就已凍結；只有 05:00 那次也沒算成功，才會看到這張沒備好卡（§4.14.6 末段）。

## 3. 時段列用字（早上／晚上等待列、中午列；原型早已使用，本節補定義；已決定，PM 2026-12-05 15:02）

| 位置 | 什麼狀態 | 用字 | 原型 |
|---|---|---|---|
| 早上／晚上時段面板標題右側 | 計畫準備中或沒備好（兩者共用，避免換字讓版面跳動） | 等素材 | 全部 `home-prep-*`、`index-noon-list-*` |
| 早上兩步的 meta | **只有計畫準備中**（`pending`） | 素材準備中 | `home-prep-pending.html` |
| 早上兩步的 meta | **只有計畫沒備好**（`failed`） | 素材沒備好，重試成功後就能開始 | `home-prep-failed*.html`、`index-noon-list-*.html` |
| 晚上第 1 步的 meta | 計畫準備中、沒備好共用（今晚題目在計畫裡） | 今晚題目也在今天的素材裡 | 同上 |
| 晚上第 2、3 步的 meta | 準備中、沒備好 | 空白 | 同上 |
| 中午面板標題右側 | 名單已凍結／沒凍結／計算中、重試中、第一次檢查中 | 還沒開始（已凍結）／還沒備好（沒凍結）／準備中（計算中、重試中、`checking`） | `home-prep-pending.html`、`index-noon-list-failed.html`、`index-noon-list-pending.html` |
| 中午那一列的 meta | 計畫準備中或沒備好、名單已凍結 | 不需要今天的素材，照常可以做 | `home-prep-pending.html`、`home-prep-failed.html` |
| 中午那一列的 meta | 名單沒凍結 | 中午的字卡還沒備好 | `home-prep-failed-noon-missing.html`、`index-noon-list-failed.html` |
| 中午那一列的 meta | 計算中、重試中、第一次檢查中 | 中午的字卡還在準備 | `index-noon-list-pending.html`、`index-noon-list-retrying.html` |

- 「素材準備中」只給計畫準備中，「素材沒備好，重試成功後就能開始」只給計畫沒備好，兩句不互換。
- **`index-noon-list-pending.html`、`index-noon-list-retrying.html`、`index-noon-list-failed.html` 的早上、晚上列示範的是「計畫已經 `failed`」**（§2：計畫 `failed` 之後才改問 `/noon/today`），所以早上列寫「素材沒備好，重試成功後就能開始」是對的，不是「素材準備中」。
- 計畫還在準備、同時中午也在計算中的組合沒有專屬原型：早上列用「素材準備中」、中午列用「中午的字卡還在準備」，由本表推得（見「不確定」9）。
- 焦點卡的標題仍是「今天的素材還在準備」「今天的素材沒備好」（§1）；本節的字只用在時段列。
- 產品畫面的 `<h1>` 是問候語，不採用原型頁的 `<title>`（例：「今天：素材準備中」）。

## 4. 改用舊文章的原因一行（T-058）｜AC-01、AC-25、ARCH v1.29 §4.13.4、§5.9.2、§11.2 第 3 步
原型：`news-fallback.html`（既有：三類都沒有新文章，`fallbackReason` 為 null）、`news-fallback-reason.html`（新增：供應商原因＋名稱一行）。名稱一行見 `morning.md`「本次備料名稱一行」。**狀態：待 PM §15.6 對照。**

### 位置與層級（手機＋電腦同一位置）
- 放在**既有的改用舊文章說明框（`.note-soft`，類別列下方、原文連結上方）裡面**，接在標題下方成為框內第二段。不另開一個框，不放首頁。
- 框的樣式不變：`sunken` 底、資訊圖示（`ink-2`）、標題粗體 600。框內文字 .875rem（既有 `.note-soft` 的大小，介於 `--font-size-body` 與 `--font-size-callout` 之間，沒有獨立 token）、行高 1.5、顏色 `--color-ink`（和既有說明相同層級）。第二段與標題間 4px。
- `role="note"`（沿用既有），不用 `role="alert"`：改用舊文章不是錯誤狀態（§5.9.1），不打斷閱讀。
- 不可點、沒有按鈕、沒有動畫。

### 三種組合
| `isFallbackArticle` | `fallbackReason` | 說明框標題 | 說明框第二段 |
|---|---|---|---|
| false | null | 不顯示說明框（一般文章；換類說明照舊在類別列旁） | — |
| true | null（三類都沒有新文章，AC-01） | 既有：「今天沒有新文章，這是 {M/D} 的文章」（讀不到日期：「今天沒有新文章」） | 既有：「AI、軟體工程、半導體產業三類今天都沒有新文章，改用最近一篇還沒讀過的文章。」 |
| true | 有值（供應商錯誤讓計畫改用舊文章） | 既有標題不變 | **換成原因句**：「今天的文章是舊的，因為{原因}。」（§5.9.2 範本）。**不再寫**「三類…都沒有新文章」，因為這時不一定是三類都沒有 |

- 名稱 null 不影響說明框；說明框有無也不影響名稱一行（`morning.md`）。
- `fallbackReason` 有值但 `isFallbackArticle` 為 false：依 §4.13.4 不應發生（不確定，見下）。建議不顯示說明框。

### 原因句（`planFailureMessage(fallbackReason)` 的輸入是 `fallbackReason`）
{供應商}＝`fallbackReason.error.provider` 的顯示名稱；沒有 `provider` 時寫「服務」。

| `fallbackReason.error.kind` | 原因句 | 和 `planFailureMessage` 現有輸出的關係 |
|---|---|---|
| `quota_exhausted` | 今天的文章是舊的，因為{供應商}的免費額度用完了（語言模型）。 | 拿掉重送時間與「不會自動改用其他或付費供應商。」：當天計畫已就緒、不會重備（§4.13.4 PM 規則 4），寫「可重送」會誤導 |
| `rate_limited` | 今天的文章是舊的，因為{供應商}暫時太忙。 | 新句（現有程式回「發生未預期的錯誤。」）；不寫秒數 |
| `unavailable` | 今天的文章是舊的，因為{供應商}暫時無法使用。 | 新句；§5.0.4 範本 |
| `timeout`（`timeout_sec` 有值） | 今天的文章是舊的，因為{供應商}超過 {n} 秒沒有回應。 | 既有句前加「今天的文章是舊的，因為」；秒數來自 `timeout_sec` |
| `timeout`（`timeout_sec` 為 null） | 今天的文章是舊的，因為{供應商}沒有回應。 | 同上 |
| `invalid_response` | 今天的文章是舊的，因為 AI 回傳的內容格式不對。 | 新句；不寫「已重試 1 次」 |
| `not_configured` | 今天的文章是舊的，因為{供應商}還沒設定金鑰。 | 新句；§5.0.4 範本 |
| `auth` | 今天的文章是舊的，因為{供應商}的金鑰無效或沒有權限。 | 新句；不寫「請 Hansheng 檢查 Supabase secrets」 |
| `region_blocked` | 今天的文章是舊的，因為{供應商}不支援目前的伺服器地區。 | 新句；§5.0.4 範本 |
| 其他（`db_failed`、`internal`、`storage_failed`…） | 今天的文章是舊的，因為發生未預期的錯誤。 | 既有通用句 |
| `paid_not_allowed` | 不顯示原因句（只留既有標題） | §4.13.4：`paid_not_allowed` 不退回舊文章，不會出現在 `fallbackReason`（不確定） |
| `news_unavailable` | 用上面 `fallbackReason` 為 null 那一列的既有說明 | §5.9.2：只在連舊文章都沒有時出現，計畫會是 `failed`（不確定） |

- 語氣：平靜、短、不怪使用者；不寫錯誤代碼、HTTP 狀態或英文錯誤訊息；`fallbackReason.step` 不顯示。
- 中英文交界補半形空格（「因為 Gemini 的免費額度…」）。

### 無障礙
- 說明框 `role="note"`；標題與原因句是兩段文字，讀起來是「今天沒有新文章，這是 11/24 的文章。今天的文章是舊的，因為…」。
- 圖示裝飾，`aria-hidden`。
- 360 寬自然換行，不橫向捲動。對比：`--color-ink` 在 `--color-sunken` 上 ≥4.5:1。

## 資料事實（Architect 回覆 2026-12-02；當時 ARCH 正文未改）

- `status` 為 `failed` 時，`POST /plan/today` 只回 `{ status:'failed', planDate, failure:{step,error,timeout_sec,failed_at} }`。沒有 `article`、`tonightQuestion`、`cardIds`、`meta`、`fallbackReason`。
- `slotAt` 由前端用 `GET /settings` 的 `slotStart` 加台北時間算出（§4.15.3）。
- 收到 `failed` 後，前端自動再呼叫 1 次，仍失敗才顯示「沒備好」，原因句用 `planFailureMessage(failure)`（§5.9.2），並放「重試」。
- `fallbackReason` 只在計畫已就緒、且改用舊文章時出現。
- 增補（ARCH v1.22，#201）：`POST /noon/today` 回 `ready`／`pending`／`failed`（皆 HTTP 200）。`ready` 帶 `cardIds`、`noonItems`、`seedRemaining`，不論計畫狀態。`failed.failure` 是中午名單的原因，形狀仍是 `PlanFailureSchema`，用同一個 `planFailureMessage`。凍結標記是 `noon_prepared_at`。租約 `noon_claimed_at` 為 180 秒。


## 不確定
1. ~~「準備中」要不要存在、要等多久~~ 已由 ARCH v1.11 §5.9.1 回答：存在（`pending` 或自己正在備料）；每 5 秒輪詢、最多 180 秒，超過顯示「沒備好」。原型拿掉「重新檢查」按鈕、改成自動檢查的說明。
2. ~~`daily_plan.error` 怎麼變成一句話~~ 已由 ARCH v1.11 §5.9.2 回答：新增 `daily_plan.failure jsonb`（step、error、timeout_sec、failed_at），前端 `planFailureMessage` 照上表分支。
3. ~~契約不一致：`SLOT_STEPS.noon`~~ 已解決：PRD v1.5 Q-41 中午只有字卡複習一步，和 ARCH §4.8.3／v1.11 §4.15.4 `SLOT_STEPS.noon = ['cards']` 一致；原型（`home-prep-*`）中午已改成一步，下方加「隨時可用」面板。
4. ~~素材沒備好時「新增字卡」能不能用~~ 已決定（PM）：入口不停用，按了才顯示原因（`add-card-error.html`，`noon.md` §3）。
5. 改用舊文章時，跟讀 5 句是否也來自那篇舊文章（應該是，`daily-prep` 同一篇）→ TechLead 確認。
6. ~~計畫 failed 時，中午複習用哪一份卡單~~ 已決定（PM 2026-12-02 補充；資料來源已由 ARCH v1.22 §4.14.6 回答）：名單已凍結時仍可做，資料來自 `POST /noon/today` 的 `ready`（或計畫 `ready` 的 `cardIds`／`noonItems`）。卡單依 AC-07；「今天只有 N 張」；0 張依 AC-26。計畫沒備好卡上的「中午仍可做」只在名單已凍結時保留。05:00 沒凍結時改用 §2 的中午沒備好卡。N＜25 的首頁示範見 `index-noon-short.html`（`home.md` §2.3）。
7. ~~`slotAt` 已是晚上時用哪張沒備好卡、小標是否寫死「早上 · 07:30」~~ 已決定（PM 2026-12-02 C）：任何時段都用同一張「今天的素材沒備好」卡，小標跟 `slotAt`，不寫死早上。見 `home-prep-failed-evening.html`。本單收窄：這只適用計畫沒備好、且目前時段不是「中午＋名單沒凍結」。
8. ~~簡化版一句的資料欄位~~ 已由 ARCH v1.23（PR #206，已合併，merge `5d42c3e`）回答：讀 `noonFallbackReason`，對表與優先順序見 `noon.md` §0b。
9. 計畫準備中、同時中午名單也在計算中：沒有專屬原型頁，用字依 §3 推得（Designer，PM 2026-12-05 15:02；不確定，無原型可對）。
10. （T-058）`fallbackReason` 有值但 `isFallbackArticle` 為 false、或 `fallbackReason.error.kind` 為 `paid_not_allowed`／`news_unavailable`：依 ARCH §4.13.4 不應發生。本規格建議不顯示原因句（保留既有標題或不顯示框），待 Architect／TechLead 確認。
11. （T-058）原因句裡 `quota_exhausted` 是否要保留「不會自動改用其他或付費供應商。」→ 本規格拿掉（當天計畫不重備），待 PM 確認。
12. （T-058）`rate_limited`、`unavailable`、`invalid_response`、`auth`、`region_blocked`、`not_configured` 的原因句是新寫的（前端 `planFailureMessage` 目前對這些 kind 回「發生未預期的錯誤。」），T-058 要在 `error-messages.ts` 補上；只用於 `fallbackReason` 這一行，不改計畫沒備好卡的既有句。
