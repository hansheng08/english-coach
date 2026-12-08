# 主導覽（`.tabbar`／`.dnav`／`.navbar`）

（Designer 2026-12-03；PM §15.6 對照已於 2026-12-03 20:33 通過。不改 PRD／AC。分頁欄數：Hansheng 2026-12-04 決定本版為今天／紀錄／設定，不設「字卡」分頁，幕僚長轉達。）

本檔是產品要實作的規格，不是請實作去複製原型（憲章 §15.4）。原型仍有 4 個分頁（含「字卡」連到 `later.html`），本單不改原型。導覽任務依賴 T-026。

本版分頁（Hansheng 2026-12-04 決定，幕僚長轉達）：**今天／紀錄／設定**。「設定」正常可進。「紀錄」在 T-044 合併前停用，見 §4。`/cards/new` 屬「今天」。本版也沒有 `/cards` 路徑；登錄之前，直接開 `/cards` 會被未知路徑規則導回 `/`。

## 1. 哪些畫面有分頁、哪些只有返回列

README 舊文第 20 行「所有頁的底部分頁／頂部導覽」列的是分頁**目的地**，第 21 行才是殼的規則。兩者看起來衝突，這裡訂死，以本節為準。

**規則（手機與電腦同一套，只換殼的樣子）：**

- **分頁根**：手機顯示底部 `.tabbar`，電腦顯示頂部 `.dnav`（置中膠囊）＋右側頭像。沒有返回列。
- **子頁**：手機與電腦都只顯示頂部 `.navbar`（返回＋標題＋頭像）。**不顯示** `.tabbar`，**也不顯示** `.dnav`。電腦寬螢幕同樣如此。
- **登入**：兩種導覽都不放，也沒有返回列、沒有頭像。
- 原型 `app.css` 有一句「流程頁的導覽列……電腦：同一列＋膠囊導覽」，與實際子頁 HTML 不符。產品以本節為準，不要在子頁加 `.dnav`。

斷點仍是 900px（DESIGN §2）：<900 走 `.tabbar`（分頁根）或 `.navbar`（子頁）；≥900 走 `.dnav`（分頁根）或 `.navbar`（子頁）。用 CSS `display:none` 隱藏的那一條，必須一併退出焦點順序與讀屏（`display:none` 即可；不要在手機把 `.dnav` 留在 DOM 裡還能 Tab 到）。

### 1.1 分頁根（有 `.tabbar`／`.dnav`）

| 規格 | 原型 | 選中分頁 | 說明 |
|---|---|---|---|
| [home.md](home.md) | `index.html`、`index-morning*.html`、`index-noon*.html`、`index-evening-*.html`、`index-noon-list-*.html`、`index-noon-simplified*.html`、`index-noon-zero*.html` | 今天 | 首頁所有狀態，含中午名單沒凍結／簡化版／0 張 |
| [prep.md](prep.md) | `home-prep-pending.html`、`home-prep-failed.html`、`home-prep-failed-evening.html`、`home-prep-failed-noon-missing.html`、`home-prep-failed-evening-noon-missing.html` | 今天 | 準備中／沒備好仍是首頁 |
| [dashboard.md](dashboard.md) | `records.html` | 紀錄 | 「學習紀錄」第一個子頁（儀表板）；頁內另有 `.subnav` |
| [growth.md](growth.md) | `growth.html`、`log.html` | 紀錄 | 成長曲線、練習紀錄清單；頁內 `.subnav` 切換。明細是子頁，見下表 |
| [settings.md](settings.md) | `settings.html`、`settings-error.html`、`settings-resume-empty.html`、`settings-resume-long.html` | 設定 | 設定本身是分頁根，不是子頁。現有產品設定頁的返回鈕，導覽任務要改成這套殼 |
| [../pwa.md](../pwa.md) 提示 | `notice-offline.html`、`notice-offline-cold.html`、`notice-update.html`、`preview-banner.html`、`preview-banner-unknown.html` | 跟底下那一頁 | 這些是疊在分頁根上的系統條／面板，不另開導覽模式；底下若是首頁，分頁仍在。位置見 `pwa.md`（提示在 `.tabbar` 上方，避開 safe-area） |

### 1.2 子頁（只有 `.navbar`）

返回目標：流程中的上一點，或該流所屬的分頁根（早上／中午／晚上／新增字卡回到「今天」；履歷依進入點返回：從設定列進入回「設定」，從晚上題目卡或首頁「上傳履歷」進入回那一頁，選中分頁一律是「設定」；練習紀錄明細回到 `log.html`）。返回列的返回鈕 ≥ 48×48，標題置中可截斷，右側頭像 48×48。

| 規格 | 原型 | 所屬分頁（給路徑歸屬用；本頁不畫分頁） |
|---|---|---|
| [morning.md](morning.md) | `news.html`、`news-fallback.html`、`shadow.html` | 今天 |
| [noon.md](noon.md) 複習 | `review.html`、`review-order.html`、`review-short.html`、`review-zero.html`、`review-recall.html`、`review-recall-cloze.html`、`review-recall-meaning.html`、`review-recall-answer.html`、`review-recall-meaning-answer.html`、`review-simplified.html`、`review-simplified-short.html`、`review-frozen-short.html`、`review-frozen-zero.html` | 今天 |
| [noon.md](noon.md) 新增字卡 | `add-card.html`、`add-card-stream.html`、`add-card-ready.html`、`add-card-partial.html`、`add-card-saved.html`、`add-card-error.html` | 今天 |
| [evening.md](evening.md) | `evening.html`、`evening-noresume.html`、`evening-record.html`、`diagnosis.html`、`retell.html`、`retell-cue.html`、`result.html`、`result-milestone.html`、`result-milestone-seen.html`、`result-milestone-60.html` | 今天 |
| [resume.md](resume.md) | `resume.html`、`resume-empty.html`、`resume-generating.html`、`resume-deleted.html`、`resume-long-name.html`、`resume-pii-zero.html`、`resume-pii-one.html` | 設定 |
| [growth.md](growth.md) 明細 | `log-detail.html` | 紀錄 |
| [errors.md](errors.md) | `error-quota.html`、`error-paid-cap.html` | 今天（中斷的是今天的練習流） |
| [prep.md](prep.md) 閱讀頁註明 | `news-fallback.html`（已列在早上） | 今天 |

### 1.3 沒有主導覽、也沒有返回列

| 規格 | 原型 | 說明 |
|---|---|---|
| [login.md](login.md) | `login.html`、`login-empty.html`、`login-server.html`、`login-offline.html` | 未登入。登入成功後進 `/`（今天）。不要在登入頁放分頁或返回 |

### 1.4 不是產品畫面（本規格不要求導覽）

- `system.html`：設計系統展示。
- `pwa-icons.html`：圖示規格展示。
- `later.html`：字卡清單／搜尋的 D2b 佔位；本版不成為產品分頁根（Hansheng 2026-12-04 決定不設字卡分頁）。
- [noon-list-failed-notes.md](noon-list-failed-notes.md)、[theme.md](theme.md)：前者是筆記；後者是「帳號與外觀」sheet，疊在當前頁上，底下的導覽殼不變。

## 2. 選中態與路徑歸屬

### 2.1 選中時的樣子（用既有 token，不只靠顏色）

地標與名稱：

- 分頁根的導覽是 `<nav aria-label="主要導覽">`（`.tabbar` 與 `.dnav` 都是）。紀錄頁內的儀表板／成長曲線／練習紀錄是另一個 `<nav aria-label="紀錄">`（`.subnav`）。設定電腦左側分類是 `<nav aria-label="設定分類">`（`.set-nav`），與主導覽分開。
- 目前這一頁所屬的分頁加 `aria-current="page"`。其他分頁不要加。停用的「紀錄」在 T-044 前不加 `aria-current`。
- 圖示裝飾用，`aria-hidden="true"`；可讀名稱就是看得見的標籤文字（「今天」「紀錄」「設定」）。

手機 `.tabbar`（未選／選中）：

- 未選：文字與圖示 `ink-2`（在 surface 上淺 5.94、深 7.59，通過 4.5:1），字重 400，圖示描邊 1.75。
- 選中：文字與圖示改 `ink`（在 surface 上遠高於 4.5:1），字重 600，圖示描邊改 **2.1**。描邊加粗與字重是非顏色線索（DESIGN §1.5、§10）。不要只改顏色。
- 每一項直向排：圖示在上、標籤在下，標籤**一律顯示**，不要做成只剩圖示。可點範圍 ≥ 48×48（原型 `min-height: 52px` 可沿用）。本版 3 欄：`grid-template-columns: repeat(3, 1fr)`。
- 底：`surface`，頂線 `line`。內距底部加 `env(safe-area-inset-bottom)`。固定在視窗底，內容區底部要留出分頁高度＋安全區，才不會被擋住（原型 `.page` 底部約 104px，產品依實測，360 寬不得橫向捲動）。

電腦 `.dnav`（未選／選中）：

- 未選：`ink-2` 文字，透明底。
- 選中：膠囊填滿 `ink`、文字 `bg`（淺色近白字深底、深色近深字淺底，對比足夠），字重 600。倒色膠囊是非顏色線索，不要拿掉改成只變字色。
- 每一項橫向排：圖示 18×18 在左、標籤在右，標籤同樣一律顯示。可點範圍至少 48×48（原型是 `min-height: 40px`，那是原型的尺寸；**產品改為至少 48px 高**，左右 padding 維持膠囊形）。
- `:hover`（僅 `(hover:hover) and (pointer:fine)`）：未選項底改 `surface`、字改 `ink`。選中項維持倒色，不要在 hover 時拆掉膠囊。
- 焦點：沿用 DESIGN §10，`:focus-visible` 2px `gold-text` 外框、offset 2px（`.tabbar` 與 `.dnav` 都是）。

不要新增 token。

### 2.2 巢狀路徑要點哪一個分頁

`App.tsx` 目前已有 `/login`、`/`、`/settings`、`/morning`、`/noon`、`/resume`，其餘未知路徑會導回 `/`（ARCH v1.26 §9.1.8）。下表的 path 是給導覽任務與後續寫單對照的**建議路徑**（TechLead 已點名的照寫；其餘依原型對應）。實際 path 由各任務單決定時，**分頁歸屬與導覽殼不變**。

| 建議路徑 | 對應畫面 | 導覽殼 | 選中的主導覽 |
|---|---|---|---|
| `/login` | 登入（含錯誤態） | 無 | — |
| `/` | 首頁、準備中／沒備好 | 分頁根 | 今天 |
| `/morning` | 早上閱讀、改用舊文章註明 | 子頁 | 今天 |
| `/shadow`（或寫在 `/morning` 底下，由任務單定） | 跟讀闖關 | 子頁 | 今天 |
| `/noon` | 中午複習各態（已在 main） | 子頁 | 今天 |
| `/cards/new` | 新增字卡各態 | 子頁 | 今天 |
| `/evening`、晚上錄音／診斷／跟讀改寫／結果等後續 path | 晚上流程各態 | 子頁 | 今天 |
| `/records` | 儀表板 | 分頁根 | 紀錄 |
| `/records/growth` | 成長曲線 | 分頁根 | 紀錄（`.subnav` 另標「成長曲線」） |
| `/records/*`（如 `/records/log`、明細） | 練習紀錄清單為分頁根；明細為子頁 | 見 §1 | 紀錄 |
| `/settings` | 設定（含錯誤、履歷列空／長檔名） | 分頁根 | 設定 |
| `/settings#resume` | 設定頁捲到「履歷」區（原型 `#resume`；左側 `.set-nav` 標目前區） | 分頁根 | 設定 |
| `/resume` | 履歷上傳／題目／刪除（設定列連出來的子頁；設定頁現有程式已連 `/resume`） | 子頁 | 設定 |

說明：

- `/morning`、`/noon` 是今天的練習步驟，不是獨立分頁，所以點亮「今天」。子頁雖然不畫分頁，歸屬仍要寫清楚，以免之後在電腦殼加回分頁時改來改去。
- `/settings#resume` 還在設定頁上，點亮「設定」，不要點亮成別的分頁。進入 `/resume` 之後仍屬「設定」。
- 在分頁根再點已選中的那一項：停在該分頁根，不要重掛一層歷史。
- 子頁的返回列不要同時再放一排主導覽。

## 3. 分頁圖示（文字說明）

來源是原型裡現用的 inline SVG（24×24 viewBox，`fill="none"`，`stroke="currentColor"`，`stroke-linecap="round"`，`stroke-linejoin="round"`）。產品依這裡重畫，不要複製原型檔。裝飾圖示一律 `aria-hidden="true"`。標籤永遠看得到。

手機圖示畫在 22×22；電腦 `.dnav` 畫在 18×18。未選描邊 1.75，選中 2.1。不要用 emoji、不要填實（選中靠描邊加粗，不是改成 fill）。

- **今天**：一棟簡單的房子輪廓。屋頂是三角形（左簷約 (4, 10.5)、頂點 (12, 4)、右簷 (20, 10.5)），牆是圓角矩形落到底部；中間挖一個長方形門洞（往上凹進去再下來）。沒有煙囪、沒有窗戶。
- **紀錄**：一張長條圖。底部一條水平基線，上面四條垂直柱，由左到右高低不同（較短、較高、中等、最右最高），柱頂不連在一起。不是日曆、不是時鐘。
- **設定**：兩條橫向滑桿，不是齒輪。上面一條軌道、圓形旋鈕偏右；下面一條軌道、圓形旋鈕偏左。旋鈕是描邊圓（半徑約 2.25）。

## 4. 過渡期：紀錄分頁尚未上線

停用規則對齊 [home.md](home.md) §4：入口留在原位並停用；不是連結、不送事件；用 `aria-disabled="true"`（不要只用原生 `disabled` 把控制項從鍵盤或讀屏拿掉）；說明句寫在 DOM，以 `aria-describedby` 讓讀屏讀到，出現時對比 ≥ 4.5:1，不要只靠變灰。與 home.md 不同的是：分頁列空間不足，說明句不常駐，改為點按／聚焦時才出現。T-044 合併後刪本節過渡態，「紀錄」恢復為可進入的分頁（連到 `/records`）。

**說明句（zh-TW，原句照抄）：** 紀錄頁還沒開放。

**說明出現的位置（選「點按／聚焦時再出現」，不用常駐一行）：**

分頁列在 360 寬是三等分，格子裡已經有圖示＋「紀錄」兩字。若在某一格下面常駐這句，不是把列高撐歪，就是折行後造成橫向擠壓。若在分頁列上方常駐一條，每次打開「今天」或「設定」都會佔一行，過渡期又會跨多張單，太吵。

因此：說明句寫在 DOM 裡（`id` 固定，例如 `nav-records-hint`），「紀錄」項用 `aria-describedby` 指過去，讓讀屏在聚焦時就能讀到。視覺上，這句預設不佔分頁列的高度；當使用者把鍵盤焦點移到「紀錄」，或點按／按下 Enter、空白鍵時，同一句以一條短提示顯示在分頁列上方（手機）或 `.dnav` 下方靠近「紀錄」膠囊處（電腦）。提示用 `surface` 底、`ink` 字（不要用 `ink-3`），必要時可加 `raised` 與細 `line` 邊，對比遠高於 4.5:1。手機提示左右不超出 gutter，可折成兩行，但不得造成 360 寬橫向捲動；垂直位置要算進 `.tabbar` 高度＋`env(safe-area-inset-bottom)`，不要被分頁列擋住（可比照 `pwa.md` 把系統卡放在分頁列上方的算法）。

角色：`role="status"`（或 `aria-live="polite"`），不要用單純的 `title` 工具提示（手機點不到、對比也不保證）。鍵盤聚焦期間提示保持可見；滑鼠或手指點按後約 4 秒再收，若焦點還在就不要收。尊重「減少動態」。點按停用項時不得推路由、不得寫歷史、不得送 `opened` 或其他紀錄事件。

「紀錄」項本身維持 48×48、標籤「紀錄」仍用未選樣式的 `ink-2`（對比已夠），不要再把字褪到 4.5:1 以下。電腦停用期間若之後有開到紀錄的快捷鍵，不要顯示、也不要回應。

### 4.1 T-044 前直接輸入 `/records`、`/records/*` 網址（使用者看到的結果）

T-044 前的做法有三種：①隱藏「紀錄」分頁；②「紀錄」分頁顯示但不可點；③直接打網址時導回 `/`（今天）。**本節採用 ②＋③，不採用 ①隱藏**：「紀錄」在 `.tabbar`／`.dnav` 留在原位、顯示但不可點（上面的停用規則），再加上直接打網址導回 `/`。

- **預期的畫面**：T-044 合併前，使用者直接輸入 `/records`、`/records/growth`、`/records/log`、`/records/log/:answerId` 網址時，最後停在 `/`（今天首頁，依當時的首頁狀態顯示），網址列換成 `/`；**不顯示錯誤頁**，也不顯示「找不到頁面」。
- **導回首頁時不帶提示**：這時首頁不出現「紀錄頁還沒開放。」。那句只在使用者在分頁列點按或聚焦停用的「紀錄」時出現。這是設計這邊定的：ARCH v1.26 §9.1.8 的過渡契約是由現有的未知路徑規則（`path="*"` → `<Navigate to="/" replace />`）導回 `/`，導回後看到的就是一般首頁；要在首頁另外補一句提示，就得做暫代，和 home.md §4 不選 (c) 暫代頁同一個理由。
- **還沒登入**：先走 `/` 的登入閘門；沒有 session 就到 `/login`，登入成功後進 `/`（§1.3）。
- **導覽殼**：到了 `/` 後就是一般首頁：分頁根殼，「今天」選中，「紀錄」仍是停用。
- **分工**：路由怎麼實作（登錄哪些路徑、用哪一種導回）由 Architect／TechLead 決定；本節只寫使用者看到的結果。
- **對照 ARCH v1.26 §9.1.8**（origin/main 目前 ARCH v1.29，§9.1.8 未改）：「T-044 合併前，任何任務單都不得在 `App.tsx` 登錄 `/records`、`/records/growth`、`/records/log`、`/records/log/:answerId`；直接輸入這些網址，由現有的 catch-all（`path="*"` → `<Navigate to="/" replace />`）導回 `/`；點按停用的「紀錄」分頁不得推路由。」路由做法和本節的預期結果一致（`replace` 不會多留一筆歷史，按返回不會回到 `/records`）。
- T-044 合併後：`/records` 登錄，直接輸入網址就進紀錄頁，「紀錄」恢復可進入。

## 5. 鍵盤順序、登入、寬螢幕

- **分頁根、手機 DOM 順序（也就是 Tab 順序）：** 系統條（預覽假資料、需要連網，若有）→ 頂列（日期／標題、頭像）→ `main`（紀錄根還會先經過 `.subnav`；設定電腦版還有 `.set-nav`）→ 底部 `.tabbar`（今天、紀錄、設定，由左到右）。`.dnav` 在手機必須不可聚焦。
- **分頁根、電腦：** 系統條 → 頂列（標題、`.dnav` 今天／紀錄／設定、頭像）→ `main`。`.tabbar` 必須不可聚焦。
- **子頁：** 系統條 → `.navbar`（返回、標題、頭像）→ `main`（若有底部 `.actionbar`，電腦改放在內容裡，不固定；手機 `actionbar` 在內容之後）。沒有主導覽。
- **登入：** 沒有主導覽。Tab 只走登入表單本身（見 `login.md`）。登入成功進 `/`。
- **寬螢幕（1280／1440）：** 內容最大寬 `--space-content-max` 1240px、置中，左右 gutter 40px。`.dnav` 在頂列中間成一組膠囊，頭像靠右。1440 只是兩邊留白加寬，不另做一組導覽。子頁仍然只有 `.navbar`，主欄＋rail 的版面規則見各畫面規格與 DESIGN §2。
- 360 寬：`.tabbar` 三等分，不得橫向捲動；項目標籤單行（「今天」「紀錄」「設定」）。

## 6. 已決定：本版不設字卡分頁

Hansheng 2026-12-04 決定（幕僚長轉達）：本版主導覽為 3 個分頁——**今天／紀錄／設定**，不設「字卡」分頁。`.tabbar`／`.dnav` 三欄。新增字卡繼續從首頁「隨時可用」入口進入，`/cards/new` 點亮「今天」。字卡清單／搜尋仍未設計，以原型 `later.html` 佔位，不成為產品分頁根；不要做會再拆掉的「字卡」暫代分頁。本單不改原型（原型仍有 4 個分頁）。
