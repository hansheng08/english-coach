# DESIGN：english-coach 設計系統（D2a＋D2b 第 1、2 批，v1.9.1）

- 編號：D-003（D2a）。分支 `design/system`。依據：`docs/design/BRIEF.md` v1.0、PRD v1.3（PR #52；v1.2 也比對過）、`english-coach-plan.md`、D1 決定（§11）、ARCHITECTURE v1.9 §9.1／ADR-014（PR #53 已於 2026-11-26 20:03 合併，f1a6077）。
- v1.1（D2 第 2 輪，2026-11-26）：依 PM 文案檢查（PR #54 留言 13 點）與 Hansheng 19:48 決定修訂：streak 條件文案、Mastered 改 M2 刻度、AC-15 無 `:has()` 退回、診斷標記可點、新增「今天只有 N 張」畫面。
- v1.2（D2 第 3 輪，2026-11-26）：M2 里程碑（Hansheng 20:25 決定）、時段標示三態（AC-21 v1.4）、PM 第 2 輪文案（PR #54 留言 7191990644）。
- v1.3（2026-11-26 22:14）：電腦快捷鍵標為「加分項、不屬 AC」（Hansheng 決定，幕僚長轉達）；§14 #1 已解決。
- v1.4（D-004，D2a 增補，2026-11-26；分支 `design/pwa-assets`）：PWA manifest 與圖示、系統提示（斷線、新版、預覽假資料）規格見新檔 `pwa.md`；登入錯誤狀態補齊（`screens/login.md`）。沒有新增 token。
- v1.5（D-005，D2b 第 1 批，2026-11-27；分支 `design/d2b-screens`）：素材沒備好（`screens/prep.md`）、錯誤與額度用完（`screens/errors.md`）、儀表板＋打卡日曆（`screens/dashboard.md`）、成長曲線＋練習紀錄（`screens/growth.md`）、履歷頁（`screens/resume.md`）。中午手動新增與設定頁因 G1 修改 AC-08／AC-26 暫停（§15.6 不並行），等 G1 合併後再做。沒有新增 token。PM §15.6 對照後（2026-11-27）：練習紀錄假資料統一、「每分鐘停頓＋贅詞」改名、日曆可往前翻月、履歷卡顯示移除了幾項；PM 的回答記為各 md 的「已決定」。
- v1.6（D-006，D2b 第 2 批，2026-11-27；分支 `design/d2b-batch2`）：依 PRD v1.5（#90）AC-26、AC-08、Q-36～Q-41 與 ARCH v1.11／ADR-017（#91、#96）。新增設定頁（`screens/settings.md`：時段開始時間、複習間隔、模型與供應商、付費、履歷、帳號、外觀；新聞輪替依 PM 決定不放）；中午只剩字卡複習一步（Q-41），首頁、結果頁、紀錄、`home-prep-*` 一起改；新增字卡改為「隨時可用」入口＋4 個狀態的新增流程（`screens/noon.md` §3）；`review-short.html` 依 Q-39 改模式 B；新增模式 A「自行回想」三種題幹＋兩種看答案狀態（`review-recall*.html`，`noon.md` §1a，T-033 待釐清 ①）；結果頁與練習紀錄的模型名稱改照 ARCH §5.9.4（「Gemini・Gemini 3.5 Flash-Lite」「Groq・Whisper Large v3 Turbo」）；新增字卡錯誤狀態（`add-card-error.html`）與中午 0 張（`review-zero.html`）；晚上題目卡拿掉「被問過幾次」、加上「還沒有履歷」版本（`evening-noresume.html`）；依 ARCH v1.11 §5.9 改「準備中」（自動輪詢，拿掉「重新檢查」）、額度用完的重送時間與供應商顯示名稱（`prep.md`、`errors.md`）；新增字卡加「沒有補齊」狀態（`add-card-partial.html`，ARCH §5.8.4）；原型底部「紀錄」全部連 `records.html`、「設定」連 `settings.html`；§8 時段範圍改成早時段自 00:00 起（Q-38）。沒有新增 token、沒有新增 JS。
- v1.7（對齊 PRD v1.6，2026-11-28；分支 `design/prd-v16-align`）：依 PRD v1.6（#106）與 Hansheng 已合併的 #96、#103、#108。中午排入 0 張改為已決定（AC-26／Q-42：打開複習即進入並完成，畫面顯示「今天只有 0 張」）；補首頁完成態 `index-noon-zero.html`、日曆／明細 11/11 例。設定頁聲音下拉加上 Kore（女聲）、Puck（男聲），顯示名稱與順序照 AC-24／Q-43，預設仍是 Ava（女聲）。Azure 額度用完用字改為已決定（AC-25／Q-44：「下個月再試」，不寫確切日期）。設定頁每月上限與本月用量對齊 ARCH v1.13／ADR-019（#108：0～1000、同意時必填、預填 300、估算非帳單、匯率 35）。AC-10 Given「隨時手動新增」改為已決定。拿掉已結案的「待 Hansheng／待決」。沒有新增 token。
- v1.7.1（PR #115 PM 對照後小修，2026-11-28；同一分支）：中午練習紀錄列本版不能點開改為已決定（PM：這是 PRD 的產品範圍；若之後要開，須先走 G1 增補 AC-22）。設定頁歷史句補齊四個聲音名稱；BRIEF 把手動新增改為隨時可用、不算中午步驟（Q-41／AC-10）。本月付費用量加「實際費用以供應商帳單為準」（ARCH §4.15.5）。
- v1.8（D 單：首頁早上／中午焦點卡與問候語，2026-12-02；分支 `design/home-focus-greeting`）：依 TechLead T-026 缺口補 `home.md`。問候語依 ARCH §4.15.3 `slotAt` 為「早安／午安／晚安」，不加名字（`AuthSession` 只有 userId、email）。補早上與中午焦點卡各狀態（尚未開始、進行中、完成、準備中／沒備好；中午 0 張打開即完成）。晚上焦點卡在 `citedExperience` 為 null（題庫題或題目已退休）時不顯示引用列、不留空白佔位，也不隱藏整張卡（ARCH v1.21 §4.13.1，PR #196；細節與「內建題庫的題目」用字見 `home.md`）。語塊 sheet 拿掉用法說明列，中文意思＝`meaning_zh`、所在整句＝`sentences[sentence_index]`（ARCH v1.21 §11.3.3 Q4）。新增 `index-morning*.html`、`index-noon*.html`、`index-noon-zero-open.html`、`index-evening-nocite.html`。沒有新增 token。
- v1.8.1（PR #197 PM 對照後，2026-12-02；同一分支）：把 `home.md` §3 改為已決定（PM 2026-12-02）：早上／中午完成態不放按鈕、不預告下一時段（A）；晚上進行中／「晚上完成了」／「今天三段都完成了」（B，加 `index-evening-progress.html`、`index-evening-done.html`、`index-evening-alldone.html`）；沒備好卡任何時段同一張、小標跟 `slotAt`，加 `home-prep-failed-evening.html`（C）；早上／中午不加鼓勵語（D）；早上只顯示類別（E）；按鈕用字含「繼續閱讀」（F）；`citedExperience` 為 null 只拿掉引用列、不加說明（G）。註明「到期舊卡 15、新卡 10」只是 AC-07 預設示範。記入 Architect 回覆（failed 回傳沒有 cardIds 等；`fallbackReason` 只在就緒且改用舊文章時出現）。留下兩項不確定：`tonightQuestion` 整筆為 null 的晚上卡；計畫 failed 時中午用哪一份卡單。沒有新增 token。
- v1.8.2（PR #197 PM 補充裁定，2026-12-02；同一分支）：`citedExperience` 為 null 時，題庫題與剛退役的履歷題用同一種處理（只拿掉引用列），不需要來源旗標。計畫失敗時中午複習仍可做：依 AC-07 補滿（先到期舊卡、再種子庫新卡）；N 可能小於 25，文案用「今天只有 N 張」，0 張依 AC-26；沒備好卡保留「中午仍可做」；資料來源由 Architect／TechLead 定，若技術做不到 PM 會重新裁定。計畫已就緒但 `tonightQuestion` 整筆為 null 時（T-039 前過渡期，ARCH §4.20）：晚上焦點卡只寫「今晚還沒有題目」，另放「上傳履歷」連結（≥48px，→ `resume.html`），不假造題目、不寫「內建題庫的題目」。補 `index-noon-short.html`（N＝12）、`index-evening-noquestion.html`。本單沒有未決事項。沒有新增 token。
- v1.8.3（PR #197 文案更正，2026-12-02；同一分支）：今晚無題目卡用字更正為「今晚還沒有題目」（晚＝晚上）。沒有新增 token。
- v1.8.4（T-036 履歷檔名與去個資計數顯示，2026-12-02；分支 `design/t036-upload-display`）：依 ARCH v1.14 §4.21（#114）與 Architect 建議。履歷卡與設定列顯示清理後的原始檔名（不改成通用 `resume.pdf`）；360 寬截斷主體、副檔名留在右邊。去個資計數只列 > 0 的類別，標籤為「n 支電話／n 個 Email／n 個地址」，全為 0 時寫「沒有找到電話、Email、地址」。新增 `resume-long-name.html`、`resume-pii-zero.html`、`resume-pii-one.html`、`settings-resume-long.html`。沒有新增 token。
- v1.8.5（PR #199 PM 對照後，2026-12-02；同一分支）：H 維持主體「…」、副檔名留在右邊；I 用「地址」不用「住址」（NFR-04）；J 維持「請留在這一頁」，離開而中斷則不顯示成功、不取代舊履歷與舊題目，不做背景上傳；K 練習紀錄保留題目、逐字稿與分數，拿掉引用履歷列、不加新標籤（AC-22／AC-12）；L 還沒上傳時設定列副標為「還沒上傳」。新增 `settings-resume-empty.html`。沒有新增 token。
- v1.8.6（中午名單沒備好／簡化版原因句，2026-12-02；分支 `design/noon-list-failed`）：依 ARCH v1.22（#201，已合併）與 PM 裁定（18:53 AC-08 例外選 (b)；19:42 收窄 #197 的 C、時段列不可死點、已凍結中午頁文案）。補「中午的字卡沒備好」卡與重試中／計算中等待頁；計畫失敗且名單沒凍結時不寫「中午仍可做」，早上／晚上焦點卡上的中午時段列連到沒備好卡。已凍結後：簡化版「今天題目是簡化版：{原因}」、N＜25「今天只有 N 張」、0 張依 AC-26，都不放「重試」；兩句同時出現時簡化版在上。原因句依已合併的 ARCH v1.23（PR #206，merge `5d42c3e`）的 `noonFallbackReason` enum 與優先順序對表。開分支時 #206 尚未進 main，提交前已合併，對表與合併後正文一致。版本號排在已合併的 #199（v1.8.4／v1.8.5）之後。沒有新增 token。
- v1.8.7（主導覽規格，2026-12-03；分支 `design/nav-spec`；2026-12-04 定稿）：把手機 `.tabbar`、電腦 `.dnav`、子頁 `.navbar` 寫進 `screens/nav.md`，供導覽任務實作（不複製原型）。解消 README「所有頁」與「首頁底部分頁、子頁返回列」的衝突：分頁只出現在分頁根，子頁（含電腦寬螢幕）不放 `.dnav`。本版分頁為今天／紀錄／設定；「紀錄」在 T-044 前停用並給說明。字卡分頁已決定不設（Hansheng 2026-12-04，幕僚長轉達）；`/cards/new` 屬「今天」。2026-12-08 補（Architect 寫 ARCH v1.26 §9.1.8 前端路由表時提出）：`nav.md` 新增 §4.1，寫明 T-044 前直接輸入 `/records`、`/records/*` 網址時，使用者看到的是導回 `/`（今天）、不顯示錯誤頁；做法是「紀錄」分頁顯示但不可點＋直接打網址導回 `/`，不隱藏分頁；路由實作由 Architect／TechLead 決定。`home.md` 的底部分頁由今天／字卡／紀錄／設定改為今天／紀錄／設定。版本號維持 v1.8.7（疊在上面的 `design/home-undefined-states` 已用 v1.8.8）。沒有新增 token。
- v1.8.8（首頁未定義狀態，2026-12-05；分支 `design/home-undefined-states`，疊在 `design/nav-spec`（d54063e）上）：QA 驗 T-026 找到兩個首頁規格缺口，PM §15.6 對照於 2026-12-05 15:02 通過並要求三項補充。① 有跳過、沒有下一步的未完成態：晚上「晚上還沒完成」、早上「早上還沒完成」（沒有單一金色主按鈕，每個已跳過的步驟一顆 `.btn-2`；時段列只數完成；沒有 `opened` 時加一句進入說明；已跳過步驟目標頁沒上線時停用優先；時段切換後焦點跟 `slotAt`、隔天不顯示昨天的未完成卡；「完成了」類版面只在全部完成時用；中午已跳過不顯示「完成」）。② 中午名單第一次檢查還在請求中（`checking`）算「計算中」，同一張卡。③ 把原型早已使用的時段列用字（「等素材」「素材準備中」等）寫進 `prep.md` §3，並註明 `index-noon-list-*` 的早晚列假設計畫 failed。新增原型頁 `index-evening-all-skipped.html`、`index-evening-skipped-unentered.html`、`index-evening-step1-done-skipped.html`、`index-morning-all-skipped.html`。沒有新增 token、沒有新增元件、沒有新增 JS；不改 PRD／AC。
- v1.8.9（T-058 晨間備料名稱與改用舊文章原因一行＋T-034 重複收藏提示，2026-12-08；分支 `design/prep-meta-line`，疊在 `design/home-undefined-states`（f8445c7）上）：`morning.md` 新增「本次備料名稱一行」：文章卡片最下方、提示之後，`--font-size-caption`、`--color-ink-2`；模板「本次備料：{文字}；{朗讀}」，null 的欄位不顯示、整行都沒有就不顯示、不補值，混合快取只顯示本次實際送出的那一組。`prep.md` 新增 §4：`fallbackReason` 有值時，既有改用舊文章說明框的第二段換成「今天的文章是舊的，因為{原因}。」，並列各 kind 的原因句與不應出現的情況。新增原型頁 `news-prep-meta.html`、`news-fallback-reason.html`。同版加入 T-034 重複收藏提示（`noon.md` §3a：沿用 `.saved` 形狀，底色改 `--color-sunken`、圖示改六角徽章＋勾、`role="status"`，文案「{chunk} 已經在你的字卡裡了，這次沒有再新增一張。」；新原型 `add-card-duplicate.html`），並處理 noon.md 三項後續：§0b 請求本體寫成 `{ retry }`；rail「今晚題目預覽」右側時間＝`slotStart.evening`（預設 21:00）；新增字卡錯誤卡能力名稱改「（語言模型）」。PM-23 §15.6 對照通過（2026-12-08）：前綴「本次備料」、名稱一行在文章最下方、原因句取代既有第二段、`quota_exhausted` 拿掉「不會自動改用…」、重複收藏提示文案與樣式、重複收藏後清空輸入框並回焦點，都照提案；原因句前綴由「今天的文章是舊的，因為…」改為「原因：…」（不重複標題），`invalid_response` 的「AI」改「語言模型」；`paid_not_allowed`／`news_unavailable` 若因資料異常出現，不隱藏原因，用「其他」句。閱讀頁／跟讀闖關的重複收藏留給 T-031（PM 建議見 `noon.md` §3a 註）。沒有新增 token、沒有新增元件、沒有新增 JS；不改 PRD／AC。
- v1.9.0（早上閱讀頁狀態 T-027b／T-028＋跳過與統計的載入狀態 T-047／T-044a／T-044b，2026-12-08；分支 `design/morning-reading-states`，疊在 `design/prep-meta-line`（9fadd45）上；D0 見 `BRIEF.md` §13）：`morning.md` 新增「閱讀頁狀態增補」：反白查詢（觸控＝底部查詢列、滑鼠＝選取下方小卡；查詢中／有意思／失敗，失敗不擋收錄）、收錄卡（Collected）與重複收藏（完整句＋「已收藏」短標，照 PM 在 `noon.md` §3a 註的建議，待 T-031 對齊）、收錄失敗、觸控位置（取代 `.selplus`）、跟唸列各狀態（待播、語音載入中、播放中、聆聽中、沒聽到、計滿、五句完成、麥克風被拒、語音沒有載入）、麥克風要求時機、「手動 +1」。`errors.md` 新增 §4 麥克風被拒的共用說明（sheet，早晚同一份文案）。`home.md` 新增 §5「跳過」送出中與失敗、§6 統計區塊載入中與失敗；`dashboard.md` 新增 §4 載入中與失敗、§5 T-045 前的子頁切換（後兩項停用＋常駐說明）。新增元件（§7）：`.saybar`／`.saypanel`、`.plus1`、`.listen`、`.lwin`／`.pline`、`.wdots`、`.speaking`、`.lookup`（`.lk-*`、`.had`）、`.mic-help`、`.loaderr`、`.skel-v`／`.skel-l`、`.skipbtn[aria-busy]`、`.meta.err`、`.subnav` 停用項。`news.html` 預設狀態改成新的跟唸列（「手動 +1」一直都在）並拿掉舊膠囊。新原型 15 頁（見 `screens/README.md`）；新頁的分頁列用 3 個分頁。沒有新增 token、沒有新增依賴；JS 只多一段原型用的小卡定位（inline、不連網）。不改 PRD／AC。待 PM §15.6 對照。
- v1.9.1（PM-25 §15.6 對照修正，2026-12-08；分支 `design/morning-reading-states`，對 aad2766）：①查詢有結果時，意思下面加灰色來源小字 `.lk-meta`（AC-24，「{供應商}・{模型}」，名稱用 origin/main `provider-labels.ts`；失敗、查詢中、斷線不顯示）；②查詢失敗文案改「原因：{原因}按「＋ 收錄」照樣會建卡，意思之後再試著補上。」，斷線改「原因：沒有連上網路。連上網路後才能收錄。」並停用「＋」；③收錄卡按任何播放鈕自動收起，觸控時收錄卡浮在跟唸列上方；已查到意思時 `POST /cards` 一起送 `meaningZh`；無意思寫「中文意思之後再補」；④新元件 `.lk-hint`（選取的格式與長度提示：整理後仍有數字或符號、超過 80 字元；資訊圖示＋灰字、不用紅色），規格是 PM 建議、不在 PRD；⑤語音沒有載入補齊 AC-25：額度用完的完整句＋「到設定」入口（`.why`，`settings.html#providers`）；⑥用不到麥克風（被佔用等）的文案；⑦「第 4 句」＝清單順序的註記、五句完成按鈕 T-031 後建議「接著跟讀闖關」；⑧首頁統計失敗在斷線時第二句改「連上網路後再按「重新載入」。」；⑨`dashboard.md` §5「T-045 之前的子頁切換」保留不動（PM-25 第 29 題的「T-045 合併後刪除」是之後才做的備註，T-045 還沒合併）。
- 修正（對 230611d，2026-12-08）：還原 230611d 誤刪的 `dashboard.md` §5「T-045 之前的子頁切換」、紀錄兩頁的停用子頁切換與 `.subnav-hint`（CSS 一併還原）——T-045 還沒合併（origin/main TASKS.md 該列「待前置」）；`news-lookup-toolong.html` 超過 80 字元時「＋ 收錄」改回可以按，是否停用待 Architect／TechLead 定上限。新原型 5 頁：`news-lookup-offline`、`news-lookup-format`、`news-lookup-toolong`、`news-mic-unavailable`、`news-audio-failed`。沒有新增 token、依賴。不改 PRD／AC。待 PM 再對照。
- PM-25 重查（2026-12-08，對 5ed2a89）：通過。已決定：超過 80 字元「＋ 收錄」維持可以按（整理後中間仍有數字或符號時照格式規則停用）；收錄卡浮在跟唸列上方；語音額度用完保留「再試一次」。修正：`news-lookup-toolong.html` 示範選取改成同一句裡的一段（117 字元、中間無標點數字符號）；`BRIEF.md` 規格位置改「dashboard.md §4～§5」；`morning.md` 兩處不確定編號引用修正。

- 方向：**R2-C 夜幕焦點**（Hansheng 2026-11-26 18:40 選定）。深色模式＝**跟隨系統＋手動三段切換（淺色／深色／跟隨系統）**。
- 交付物：本文件、`tokens.json`、元件展示頁 `prototype/screens/system.html`、可點的靜態原型 `prototype/screens/*.html`（假資料）、畫面規格 `screens/*.md`、基準截圖 `screens/shots/`。
- 範圍：D2a＝登入、首頁今日任務、早上閱讀、跟讀闖關、中午複習、晚上口說（診斷 AC-15、跟讀改寫、無稿重答、結果）＋主題切換。D2b 第 1 批補上紀錄、履歷、錯誤、素材沒備好；第 2 批補上設定、新增字卡。字卡清單／搜尋仍以 `later.html` 佔位。

## 1. 原則
1. **一次只聚焦一件事**。每個畫面頂部一個深藍「焦點卡」（hero），只放「現在要做的那一步」和一個主按鈕；其餘資訊在下方淺色面板。
2. **安靜的高級感，不是 AI 樣子**。不用紫色漸層、玻璃擬態、發光、emoji 圖示、吉祥物、彩帶。顏色只有深藍（墨）、一個金色強調、語意綠紅。
3. **鼓勵要真實、要節制**。只顯示 PRD 有的東西：streak（AC-21、AC-26）、Mastered 數與 M2 目標刻度（AC-20、AC-21、PRD §3 M2）、目標語塊有沒有講出與加分（AC-18）。數字是主角，不用誇張文案，不用「太棒了！」。
4. **手機與電腦同樣用心**。手機 360 是單欄＋底部分頁；電腦 1280 是頂部導覽＋主欄＋右側 rail，不是把手機版放大。
5. **狀態不只靠顏色**。卡片狀態、對錯、診斷標記都用形狀／線型／文字區分，色盲與深色模式下仍可辨識。

## 2. 版面與格線
| 項目 | 手機（<900px） | 電腦（≥900px） |
|---|---|---|
| 外距 | `--space-gutter-mobile` 16px | `--space-gutter-desktop` 40px |
| 最大寬 | 100% | `--space-content-max` 1240px，置中 |
| 導覽 | 見 `screens/nav.md`。本版底部分頁 `.tabbar` 為今天／紀錄／設定（Hansheng 2026-12-04 決定不設字卡分頁，幕僚長轉達）。分頁根才顯示 `.tabbar`；子頁頂部 `.navbar`（返回＋標題＋頭像） | 分頁根才顯示頂部 `.dnav` 置中膠囊＋右側頭像；子頁同樣只用 `.navbar`，不放 `.dnav` |
| 主內容 | 單欄 | `.cols`：主欄 1fr＋rail `--space-rail` 340px，間距 24px |
| 主要動作 | 底部固定 `.actionbar`（含 safe-area） | 放在焦點卡內或 rail 底部，不固定 |
| 閱讀行寬 | 100% | `--space-read-max` 68ch |
- 斷點只有一個：**900px**（CSS 變數不能用在 media query，所以寫在這裡，不進 tokens）。412／768 走手機版，768 為單欄加寬；1440 只是置中加留白。
- 輸入方式：`(hover:hover) and (pointer:fine)` 才顯示鍵盤快捷鍵提示（`kbd`）與 hover 提示；觸控裝置一律隱藏。

## 3. 字體
- 只用系統字（Q-35 結案「不新增字型依賴」）。`--font-sans`：
  `-apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, "Segoe UI", "Noto Sans TC", "Noto Sans CJK TC", "PingFang TC", "Microsoft JhengHei", sans-serif`
- 字級（rem，以 16px 為底）：

| token | 尺寸 | 用途 |
|---|---|---|
| `--font-size-display` | 2.75rem | 結果頁大數字（streak） |
| `--font-size-timer` | 3.25rem | 錄音計時（300 字重，tabular-nums） |
| `--font-size-title-1` | 1.75rem | 焦點卡標題 |
| `--font-size-title-2` | 1.375rem | 頁內大標、統計數字 |
| `--font-size-headline` | 1.0625rem | 面板標題、清單主文字 |
| `--font-size-read` | 1.0625rem | 英文閱讀內文（行高 `--font-leading-read` 1.75） |
| `--font-size-body` | .9375rem | 一般內文 |
| `--font-size-callout` | .8125rem | 次要說明 |
| `--font-size-caption` | .75rem | 標籤、單位 |
| `--font-size-micro` | .6875rem | 底部分頁文字（只限這裡） |
- 字重：300（只用在拉丁數字，如計時）、400、500、600（標題）、700（極少）。中文只用 400／600。
- 數字一律 `font-variant-numeric: tabular-nums`。

## 4. 色彩（淺色／深色）
完整值見 `tokens.json`；展示見 `system.html`。角色：
- **底與面**：`bg`、`surface`（卡片）、`sunken`（凹槽、輸入框底）、`raised`（分段控制選中的那一格；深色時比 surface 亮）。
- **文字**：`ink`（主）、`ink-2`（次）、`ink-3`（第三層、已跳過）。
- **焦點卡**：`hero`／`hero-2`（深藍漸層），上面用 `on-hero`、`on-hero-2`、`hero-track`、`hero-line`、`good-on-hero`。深色模式下 hero 比 bg 亮一階，仍是「夜幕」。
- **金色強調**：`gold`（主按鈕底、進度、焦點）、`gold-hover`、`on-gold`；文字用 `gold-text`（淺色模式加深成 #8A6200 才夠對比）、`gold-soft`（底色標記）。
- **語意**：`good`／`good-soft`／`on-good`，`bad`／`bad-soft`，`grammar`（文法波浪線），`up`（升級語塊底線）。
- **按鈕**：`btn`／`on-btn`／`btn-hover`。淺色＝墨底白字；深色＝金底墨字。
- **其他**：`line`、`track`、`scrim`（遮罩）、`theme-bar`（瀏覽器 theme-color）。
- 規則：金色只用在「現在該做的」與「進度」；一個畫面只有一個金色主按鈕。

## 5. 間距、圓角、陰影
- 間距 4 的倍數：`--space-1`…`--space-14` = 4/8/12/16/20/24/32/40/56px。
- 觸控最小 `--space-tap-min` 48px（Android 主驗收裝置）。
- 圓角：`xs` 6（kbd、小標）、`sm` 10（chip、輸入）、`md` 14（按鈕、清單）、`lg` 18（面板）、`xl` 22（焦點卡、sheet）、`pill`。
- 陰影只有兩個：`--shadow-float`（sheet／popover）、`--shadow-seg`（分段控制選中格，深色為 none，改用 `raised` 顏色區分）。卡片不用陰影，用 `line` 細框或底色層次。

## 6. 動態
- 只用純 CSS（keyframes）；產品端可用原生 `element.animate`（ADR-014）。**只動 `transform` 與 `opacity`**，不動顏色、尺寸、陰影。
- 全部動畫放在 `@media (prefers-reduced-motion: no-preference)` 內；使用者開「減少動態」時畫面直接是最終狀態。
- 時長：`--motion-duration-fast` 140ms（按壓）、`base` 240ms（出現）、`slow` 900ms（進度填滿）、`breathe` 2400ms（呼吸）。曲線 `--motion-ease-out`、`--motion-ease-standard`。

| 名稱 | 用在 | 做法 |
|---|---|---|
| ec-fill | 進度條、三段進度 | scaleX 0→1 |
| ec-rise | 7 天長條 | scaleY 0→1 |
| ec-breathe | 「下一步／進行中」圓點 | opacity 1↔.55 |
| ec-up | 底部 sheet | translateY＋opacity |
| ec-tick | M2 里程碑剛跨過的刻線 | scaleY 0→1＋opacity（延遲 700ms） |
| ec-in | 列表出現 | translateY 4px＋opacity |
| ec-level | 錄音音量條 | scaleY |
| ec-ring | 錄音中外環 | ::after scale＋opacity |
| ec-fade | 電腦版 sheet／popover | opacity |
- 按鈕按壓：`transform: scale(.98)`，140ms。

## 7. 元件規格（展示：`system.html`）
- **按鈕**：`.btn`（52px 高，圓角 md）、`.btn-lg`（56px）、`.btn-gold`（焦點卡內主動作）、`.btn-2`（次要，sunken 底）、`.btn-ghost`、`disabled`（ink-3 文字＋說明原因，如「還差 2 個語塊」）。`.icon-btn` 48×48。電腦版按鈕右側可帶 `kbd` 快捷鍵。
- **焦點卡 `.hero`**：深藍漸層＋右上微弱放射光（::before）；結構＝時段標籤（gold）→ 標題 → 內容 → 進度 → 主按鈕（完成態不放）→ 一句鼓勵（on-hero-2；只在晚上尚未開始，早上／中午不加，見 `screens/home.md`）。
- **D2b 第 1 批新增**（規格在各畫面 md）：等待點 `.dot.wait`（斜紋圓，素材沒備好時不能做的步驟）、`.note-soft`（一般說明框）、錯誤卡 `.errcard`＋保留列 `.kept`＋按鈕列 `.eact`、`.kv`、`.tag`、紀錄子頁切換 `.subnav`、打卡日曆 `.cal`（每格三條，三態同 §8）、折線圖 `.chart`（inline SVG，手機／電腦各一個 viewBox）、上傳區 `.drop`、紅底按鈕 `.btn-danger`（文字 `bg` 色）。
- **步驟狀態 `.dot`**（AC-26）：完成＝綠底白勾、下一步／進行中＝金框＋實心點（呼吸）、未做＝空心圈（可「跳過」）、已跳過＝跳過圖示＋刪除線＋「已跳過」文字。
- **字卡狀態 `.state`**（AC-19）：名稱照 PRD 用英文 Collected／Learning／Reviewing／Mastered；形狀＝空心圈 → 半滿 → 實心 → 金色菱形；形狀＋文字，不靠顏色。
- **進度**：`.segs` 三段（錄音／診斷／跟讀重答）、`.m2`（Mastered 累積，量尺 0～60，刻線在 15＝第 4 週、60＝第 12 週，PRD §3 M2；達成的刻線變金色，下方標數字與週次；`aria-label` 讀出是否達成）、`.meter`（一般進度，如複習 8／25）、`.spark` 7 天長條（今天＝外框）、`.pips` 次數點（跟唸 0/2、TTS 3/3）。
- **清單 `.item`**：左圖示＋主文字＋說明＋右側時間或動作；「跳過」按鈕 ≥48px。
- **分段控制 `.seg`**：radio 實作，每格 ≥48px 高；用在主題切換、AC-15 手機檢視切換。
- **底部 sheet `.sheet`**：手機從底部升起（scrim＋把手）；電腦版置中對話框，帳號 sheet 改為右上 popover（`.pop`）。
- **表單**：`.field` 標籤在上、輸入框 52px、錯誤＝bad 文字＋圖示＋框線，訊息寫原因與下一步。
- **診斷標記**（AC-15）：文法＝`grammar` 波浪底線、贅詞＝刪除線、太口語＝`gold-soft` 底色、停頓＝`停 3.4 秒` 膠囊、升級語塊＝`up` 粗底線。每種都有圖例；電腦版 hover 顯示說明（`data-tip`）。
  - **可點的說明（觸控與鍵盤等效）**：文法、贅詞、太口語三種標記是 `<button class="mk">`。點一下（或 Tab 到標記按 Enter／Space）在該句下方開一則說明（`.mnote`，深藍底，例：「have　文法：have → had」），`aria-expanded` 同步；再點同一個、按說明的 ✕（48×48）或按 Esc 關閉，焦點回到標記。一次只開一則。電腦（`hover:hover and pointer:fine`）hover 仍顯示同樣的短提示。
  - **點擊範圍**：標記用 `::before` 擴大到 48×48（置中）。相鄰兩行的標記擴大範圍會重疊，所以字本身（`.w`）疊在所有擴大範圍之上：看得到的字永遠點到自己，重疊的邊緣由相鄰標記共用（符合 WCAG 2.5.8 的間距規則）。停頓膠囊本身就寫秒數，不做成按鈕。
  - **沒有 JS 時**：按鈕不會開說明，但圖例仍說明每種標記。
- **AC-15 手機切換的退回**：切換用 `:has()` 隱藏欄位，選擇器錨在對照區塊 `.cmp`（不錨在 `:root`／`body`，照 ARCH §9.1）。瀏覽器不支援 `:has()` 時，`@supports not selector(:has(*))` 把切換列整個藏起來，畫面固定是預設的「逐句對照」（原逐字稿＋Senior 版上下排），所以一定看得到原逐字稿；`:has()` 的隱藏規則在不支援的瀏覽器會整條失效，不會誤藏。
- **系統提示**（`pwa.md` §3）：`.sysbars`（頁面頂端 sticky）裡的「預覽：假資料」條 `.pv-bar`（`sunken`＋虛線下緣）與「需要連網」條 `.net-bar`（反白：`ink` 底 `bg` 字）；底部「有新版本」卡片 `.upd`（`surface` 卡片＋次要按鈕「更新」）。
- **v1.9.0 新增**（規格在 `screens/morning.md`「閱讀頁狀態增補」、`errors.md` §4、`home.md` §5～§6、`dashboard.md` §4～§5）：
  - 跟唸列 `.saybar`（手機在 `.actionbar` 裡；電腦是 rail 的 `.saypanel`；語塊 sheet 裡同一個）：狀態列 `.say-st`（圖示＋文字＋「●○ 1／2」）＋細線（播放進度 `.pline`、剩餘聆聽時間 `.lwin`，3px）＋動作列 `.say-act`（主按鈕撐滿＋「手動 +1」）。T-042 重用（目標 3）。
  - 「手動 +1」`.plus1`：52px 高、≥112px 寬，`surface` 底＋1.5px `ink-2` 框，「手動 **+1**」；一直都在。
  - 聆聽中 `.listen`：28px 高 `gold-soft` 膠囊，麥克風＋三條小音量（`ec-level`）；不沿用晚上的計時與大音量條。正在播／聽的句子 `.speaking`（`gold-soft` 底）。等待點 `.wdots`（三個呼吸點）。
  - 反白查詢 `.lookup`：觸控（`pointer:coarse` 或 <900px）＝底部查詢列；滑鼠＝選取下方 340px 小卡。內含 `.lk-q`（反白詞句）、`.lk-m`（意思）、`.lk-load`、`.lk-err`（資訊圖示、不用紅色）、`.lk-done`（收錄卡，`good-soft`）、`.lk-dup`（重複，`sunken`＋六角徽章）、`.had`（不可點短標「已收錄」「已收藏」）。v1.9.1 新增：`.lk-res`（意思＋`.lk-meta` 來源小字：caption、`ink-2`，AC-24）、`.lk-hint`（格式與長度提示：資訊圖示＋灰字，不用紅色）、`.lookup.is-done`（觸控時收錄卡浮在跟唸列上方，按播放自動收起）；跟唸列的語音失敗狀態用 `.bad-ic`（`bad` 圖示）＋`.why`（完整原因句，callout 字級、`ink-2`）＋「到設定」連結。
  - 麥克風說明 `.mic-help`（`.sheet`）：早晚共用。
  - 區塊載入失敗 `.loaderr`（`sunken` 底＋`bad` 警告圖示＋粗體一句＋說明＋「↻ 重新載入」）；骨架 `.skel-v`（數字）、`.skel-l`（線條）。
  - 「跳過」送出中 `.skipbtn[aria-busy=true]`（呼吸點＋「跳過中」）、失敗 `.item .meta.err`（`bad` 字＋警告圖示）；`.subnav` 停用項（`aria-disabled`、`ink-2`＋小鎖）＋`.subnav-hint`。
- **表單訊息 `.alert`**：表單最上面，`bad-soft` 底＋1px `bad` 框＋圖示＋粗體標題＋一句說明，`role="alert"`；用在不是某一欄寫錯的錯誤（離線、服務錯誤，見 `screens/login.md`）。
- **語塊 `.chunk`**：內文中點狀底線，可點開 sheet（意思、例句、播放、跟唸、收錄）。
- **設定頁元件**（D-006，`screens/settings.md`）：`.set`（電腦左側 sticky 目錄 `.set-nav`＋內容欄 `.set-main`）、`.set-sec`（每區一張卡）、`.times`／`.tm`（時＋分兩個原生下拉，分只有 5 分鐘倍數）、`.rules`（規則清單，灰字圓點）、`.nums`（數字欄格線，手機 2 欄、電腦 3 欄）、`.sec-act`（區塊底部「儲存」「還原預設」＋狀態）、`.ro`（供應商單選列：名稱＋說明＋`預設`／`付費` tag；付費且未同意時停用）、`.sw`（開關，原生 checkbox `role="switch"`）、`.linkrow`（整列連結）、`.selrow`（標籤＋整寬原生下拉，用在診斷模型、聲音）。欄位錯誤沿用 `.input.err`＋紅字，區塊底部 `.alert` 總結。
- **隨時可用面板 `.anytime`**（D-006，首頁）：時段面板下方，`.any-it` 列（≥48px）；「預覽今晚題目」用 `<details>` 就地展開（不換頁，不算進入晚上）。沒有勾與進度，跟步驟列在形狀上區分。
- **新增字卡**（D-006，`add-card*.html`）：`.addpg .qbox`（輸入＋範例 chip）、`.gen`（產生結果：chunk 大字＋發音鈕、中文、例句〔chunk 金色底線〕、同義替換 chip `.syn`）、`.skel`（骨架條）、`.wait`（呼吸點＋文字）、`.saved`（綠色成功橫幅，履歷刪除也用）、`.recent`（最近新增清單）。

## 8. 遊戲化鼓勵的呈現
- 只用 PRD 功能：streak（連續天數，含 7 天長條）、Mastered 數＋M2 刻度（第 4 週 15、第 12 週 60；Hansheng 2026-11-26 19:48 決定，取代舊的單一目標刻度）、目標語塊講出與否（講出＝綠勾＋點數；沒講到＝空心 ✕＋「這次沒講到，下次再試」；不承諾哪天出現，到期日照 AC-09）、跟讀解鎖（「第 4 句解鎖了」）。
- 樣式：數字大、文案短、語氣平實；不放彩帶、不放動畫角色、不放音效、不用 emoji。
- **M2 里程碑**（Hansheng 2026-11-26 20:25 決定；PRD §3 M2、AC-22 v1.4 的刻度）：
  - 時機：Mastered 累積數**跨過 15 或 60** 的那次結果頁。**每個刻度只出現一次**；之後再打開結果頁或之後的結果頁，只剩 `.m2` 上變金色的刻線。
  - 位置：結果頁 Mastered 面板頂部，面板加 `.ms-hit`（1px `gold-text` 細框＋上方 `gold-soft` 漸層到 surface）。手機排在 streak 焦點卡之後；電腦在右欄最上面。
  - 內容：刻線圖示（一條量尺＋一根立起的刻線，呼應 `.m2` 的金色刻線，不用星星或獎盃）＋小標「M2 第一個刻度」＋標題「Mastered 跨過 15 個」＋一句「M2 的目標是第 4 週 15 個。下一個刻度：第 12 週 60 個。」；60：「M2 第二個刻度／Mastered 跨過 60 個／M2 的目標是第 12 週 60 個，兩個刻度都過了。」不寫「第 4 週目標達成」，因為跨過的時間不一定在第 4 週。
  - 動態：面板 `ec-in`（淡入＋上移 4px），剛跨過的刻線 `ec-tick`（由下往上長出）。`prefers-reduced-motion: reduce` 時全部靜止，直接顯示最終畫面。
  - `role="status"`，讀屏會念出標題與說明。
  - 「只出現一次」怎麼記（存哪裡、跨裝置怎麼算）：**不確定，交 Architect**（§14）。原型用兩個靜態頁示範：`result-milestone.html`（第一次）、`result-milestone-seen.html`（再次打開，沒有里程碑、刻線仍是金色），頁內有「原型示範」連結互相切換；`result-milestone-60.html` 是 60 的版本。
- **時段標示（AC-21 v1.4，結果頁與 D2b 儀表板共用）**：完成＝實心條＋勾；**有進入但未全部完成（含有步驟跳過）**＝斜紋條＋跳過圖示＋「有跳過」字樣（不是勾）；未進入＝空軌、無標示。某段有進入沒全部完成時用第二種，`aria-label` 逐段念出（中午只有一步，讀屏文字用「有進入，沒答完」）。
- **streak 條件文案**（AC-26；Hansheng 19:48 決定；時段範圍依 PRD v1.5，#90）：
  - 定義：「打開時段」＝在該時段內進入該段第一步；打開第一步畫面就算進入，之後跳過也算。時段範圍：早自當天 00:00（Q-38）到中午開始前；中自開始時間到晚上開始前；晚自開始時間到當天 23:59。中午只有字卡複習一步：打開複習＝進入，當天排定的卡全部答完＝完成（Q-41）。新增字卡、預覽今晚題目不是步驟。
  - 已跳過的步驟：「已跳過，不算完成；三段都在時段內進入過第一步，streak 就不中斷」。
  - 首頁晚上還沒開始時，焦點卡：「23:59 前打開晚上第一步，這段就算進入，連續會變成 24 天」（只要打開第一步畫面就算，不必按下錄音；晚上這段顯示「還沒開始」，第一步標「下一步」）。
  - 晚上焦點卡的履歷引用列：`tonightQuestion.citedExperience` 有值才顯示「題目引用你的履歷：…」；為 null（題庫題，或今天已選的履歷題因刪除／換新履歷被退休，AC-12）時不顯示引用列、不留空白佔位、不加說明，也不隱藏整張卡（已決定，PM 2026-12-02 G）。詳見 `screens/home.md` §2.1。來源：ARCH v1.21 §4.13.1（PR #196，已於 2026-12-02 合併）。
  - 晚上進行中／完成的首頁焦點卡（已決定，PM 2026-12-02 B）：進行中標題「第 N 步」、同一題、繼續按鈕；晚上完成「晚上完成了」、不放主按鈕；三段都完成時首頁沿用結果頁「今天三段都完成了」。有跳過、沒有下一步時用「晚上還沒完成」（早上「早上還沒完成」），不用「完成了」；那些完成版面只在每一步都是完成時用（已決定，PM 2026-12-05 15:02）。詳見 `screens/home.md` §2.1。
  - 素材沒備好：任何時段都用同一張「今天的素材沒備好」卡，小標跟 `slotAt`，不寫死「早上 · 07:30」（已決定，PM 2026-12-02 C）。詳見 `screens/prep.md`、`home.md`。
  - 結果頁：三段都完成時「今天三段都完成了」＋「早上 2／2 步、中午 25／25 張、晚上 3／3 步。」；有一段沒全部完成時「今天三段都打開了」（不用「完成」）＋一句說哪一步被跳過、streak 照算（D2b 第 2 批起原型示範全部完成的那天；舊的「中午跳過的『手動新增』」文案作廢，因為中午已沒有這一步）。
  - 「完成」只用在步驟與時段本身（例：早上 2／2 完成），「打開」只用在 streak 條件，兩者不混用。
  - **首頁問候語**（2026-12-02）：只寫「早安」「午安」或「晚安」，**不加名字、不用 Email**。依目前時段，不用固定鐘點：目前時段＝ARCH §4.15.3 `slotAt(minuteOfDay, slotStart)`（morning 從當天 00:00 到中午開始前，含設定的早上開始時間之前；noon 從中午開始到晚上開始前；evening 從晚上開始到 23:59）。三段都完成時問候語不改。詳見 `screens/home.md` §1。

## 9. 主題（深色模式）規格，對齊 ADR-014
- 三個狀態：淺色、深色、跟隨系統（預設）。
- **位置**：每頁右上頭像 →「帳號與外觀」sheet（手機底部 sheet／電腦右上 popover），裡面第一個控制項就是三段 `.seg`（太陽／月亮／半圓圖示＋文字）。下方即時說明：「跟隨系統，現在是淺色。只存在這台裝置。」D2b 的設定頁放同一個控制項。
- **儲存與套用**（照 ADR-014，原型已照做）：`localStorage['ec-theme']` = `system`｜`light`｜`dark`；手動時在 `<html>` 設 `data-theme`，跟隨系統時移除。`<head>` 先放 `color-scheme` meta、兩個依 media 的 `theme-color` meta、再放極小 inline script（避免閃白），再載 CSS。手動模式時 theme-color 改成單一值（`--color-theme-bar`）。
- **CSS 三段**：`:root`（淺色）→ `@media (prefers-color-scheme: dark){ :root:not([data-theme="light"]) }` → `:root[data-theme="dark"]`。原型的 `app.css` 這段由 tokens.json 產生。
- 原型專用：網址參數 `?theme=light|dark` 只為截圖，產品不需要。

## 10. 無障礙
- 對比：所有文字 ≥4.5:1（大字 ≥3:1），淺色、深色都檢查過（token 配對表＋逐頁實際文字檢查，見 PR）。
- 觸控目標 ≥48×48。例外：英文內文中的語塊連結（24px 高，屬 WCAG 2.5.8 行內例外），同一頁下方語塊清單另有 48px 的入口。診斷標記用擴大點擊範圍（§7）。
- 標記與狀態都用形狀＋文字，不只靠顏色。
- 圖示一律 inline SVG（`currentColor`），按鈕有文字或 `aria-label`；裝飾圖示 `aria-hidden`。
- 焦點：`:focus-visible` 2px `gold-text` 外框（焦點卡上改 `gold`）＋2px 位移。
- 鍵盤（**加分項、不屬 AC**（Hansheng 2026-11-26 決定保留；產品可選做，不列入驗收））：電腦版主要動作有快捷鍵（R 開始錄音、1–3 評分、1–5 勾語塊、Space 停止、N 無稿）；只是加速，不取代按鈕。
- 減少動態見 §6。語言標示：英文內容 `lang="en"`。

## 11. Token 格式（U-4，Designer 決定）
- 採 ARCH §9.1 最小格式，`tooling/tokens-css.mjs` 可直接吃：
  - 第一層群組只有 `color`、`space`、`radius`、`font`、`shadow`、`motion`。
  - 名稱 `[a-z0-9-]`；字串值＝兩種主題共用；`{ "light": …, "dark": … }`＝分主題。
  - 輸出 `--<group>-<name>`，例如 `--color-ink`、`--space-4`、`--radius-lg`。
- Designer 的補充規則：
  1. **`$` 開頭的 key 一律是說明**（目前只有頂層 `$meta`），產生器略過（Architect 已在 PR #53 9194b83 確認：`$` 開頭的 key 略過，#54 的 token 形狀完全相符）。
  2. 不新增群組，子類別寫進名稱：字級 `font-size-*`、字重 `font-weight-*`、行高 `font-leading-*`；版面尺寸放 `space`（`space-tap-min`、`space-content-max`、`space-rail`、`space-read-max`、`space-gutter-*`）；時長與曲線 `motion-duration-*`、`motion-ease-*`。
  3. `color-theme-bar` 給 theme-color meta 用（manifest `theme_color` 照 ADR-014 用淺色 `--color-hero`）。
  4. 斷點、z-index 不進 tokens（不能當 media query 變數），寫在本文件。
  5. 元件內部的臨時變數（如 `--h`、`--l`、`--d`，長條高度與延遲）不是 token，不受 css-literals 限制以外的規則影響。
- 目前 82 個 token，其中 29 個有深色值。

## 12. 字型堆疊與 Segoe UI（U-5：已加入，放在 Roboto 之後、中文字型之前；tokens.json `font-sans`、`app.css` 由 token 產生）
- **拉丁／中文退回順序**：瀏覽器逐字找字型。拉丁字母在 Mac/iOS 用 SF（`-apple-system`／`BlinkMacSystemFont`）、Android 用 Roboto、Windows 用 Segoe UI；中文字落到後面的 Noto Sans TC／Noto Sans CJK TC（Android）、PingFang TC（Apple）、Microsoft JhengHei（Windows）。不加 Segoe UI 時，Windows 的英文會改用 Microsoft JhengHei 內附的拉丁字，字距與數字形狀較差，和其他平台差很多。
- **字重**：Segoe UI 有 Light 300／Semilight／Regular／Semibold 600／Bold，正好對應本系統用到的 300/400/600；Microsoft JhengHei 只有 Light／Regular／Bold，中文 600 會用 Bold 顯示（略重，可接受）。
- **Windows 太細的疑慮**：之前擔心的是「中文細字在 Windows 上發虛」。R2-C 的中文只用 400／600，300 只用在拉丁數字（計時），而 Segoe UI Light 在 ClearType 下清楚，所以疑慮基本消失。
- **Roboto 放在 Segoe UI 前面**：Windows 有裝 Roboto 時，Android 與電腦的英文看起來一致（主驗收裝置是 Android）。
- 未驗證：box 只能看 Android 系字型（Roboto＋Noto Sans CJK TC）；Windows 真機尚未看過（不確定）。Win11 可另加 `"Segoe UI Variable Text"`，這版先不加。

## 13. 原型與檔案
- `prototype/screens/index.html` 首頁；其他畫面與流程連結見 `screens/README.md`。直接用瀏覽器開檔即可，不需伺服器、不連外。
- `app.css` 的 token 區塊由 tokens.json 產生（Designer 本機產生器，不進 repo）；其餘 CSS 引用 token，不寫死顏色（頁面內只有長條高度等元件變數）。
- PWA 圖示來源 `assets/icons/*.svg`＋PNG（192／512，any＋maskable），規格與預覽頁見 `pwa.md` §2、`prototype/screens/pwa-icons.html`。D-004 的新原型頁沒有新增 JS（沿用各頁共用的主題 script；由首頁衍生的提示頁帶著首頁原有的 R 鍵示意）。
- inline JS（Architect 判定：附條件可接受，PR #54 留言 7192055349）：(a) 主題切換（head 防閃＋切換／同步）；(b) 診斷頁勾選語塊的計數與診斷標記說明的開關（Esc 關閉）；(c) 首頁 R 鍵、診斷頁 1–5 鍵快捷鍵示意。條件：只用 inline 原生 JS、不連網路、不放外部 script／CDN（之後 D2 增補也照這個標準）；產品不 import、也不複製這些 JS，互動由 React 重寫。只屬於原型、不是產品規格：`?theme=` 網址參數（產品主題 script 照 ARCHITECTURE §9.1.4，不讀網址參數）、註記用 `innerHTML` 組字串（產品改用 React 文字渲染）。AC-15 的 `:has()` 切換可照用（ARCHITECTURE §9.1.5.1）。快捷鍵為加分項、不屬 AC（§10）。

## 14. 不確定（待確認）
1. （已解決）快捷鍵是否進產品：Hansheng 2026-11-26 22:14 決定保留電腦快捷鍵（1–5、R 等），標為「加分項、不屬 AC」，產品可選做，不列入驗收（§10）。
2. （已解決）主題偏好只存在這台裝置、不跨裝置同步（ADR-014，PR #53 合併）。
3. Windows 字型呈現未真機驗證（§12）。
4. （已解決）時段邊界照 PRD v1.4 寫入文案；PR #56 已合併（9b220d1，2026-11-26 20:36 台北），合併內容與先前對照的 a811cb2 相同。
5. （ARCH v1.11 已回答）M2 里程碑「只出現一次」記在 `settings.ui.m2_seen`，跨裝置同步、只加不刪，數量回落再跨過不會再出現（§4.16.4；產品行為待 Hansheng 確認）。
6. （PM 第 2 輪已確認並修正）「今天只有 N 張」說明：「新卡和種子庫都用完了，多的到期舊卡也補不滿，今天是舊卡 14＋新卡 4，共 18 張。」
7. （已解決）「字卡」是否成獨立分頁：Hansheng 2026-12-04 決定本版不設字卡分頁，主導覽為今天／紀錄／設定（幕僚長轉達）；`/cards/new` 屬「今天」。字卡清單／搜尋仍未設計，以 `later.html` 佔位，不是產品分頁根。待確認項目見 `screens/{prep,errors,dashboard,growth,resume,settings,noon}.md`「不確定」。
8. 診斷標記點擊範圍：相鄰標記重疊處共用邊緣（字本身一定點得到），若 QA 要求每個標記都有完整不重疊的 48×48，需要加大行高（會讓逐字稿變鬆）→ QA／TechLead。
9. PWA 與登入錯誤的待確認項目見 `pwa.md` §4 與 `screens/login.md`「不確定」。
10. v1.9.0 的待確認項目見 `screens/morning.md`「閱讀頁狀態增補／不確定」與 `screens/errors.md` 不確定 6；觸控查詢列的位置需 Hansheng 在 Android Chrome 真機確認。既有原型頁仍是 4 個分頁，之後另批統一成 3 個。
