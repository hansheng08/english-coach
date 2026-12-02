# 晚上口說｜AC-13～AC-18、AC-20
## 題目（`evening.html`）
- 還沒有履歷（`evening-noresume.html`，Hansheng 隨 #93 合併決定）：題目來自內建題庫，引用列改成「內建題庫的題目」＋金色底線連結「上傳履歷，改練你自己的題目」（≥48px）→ `resume-empty.html`。其餘同下。
- 焦點卡：題目＋「引用你的履歷：…」（不顯示「被問過幾次」，幕僚長 2026-11-27 決定，見 `resume.md`）＋三段進度＋大錄音鈕（電腦 R）。「建議 2～3 分鐘，3 分鐘會自動停止」。rail：今天複習過的 3 個語塊（含狀態，講出 Reviewing 的語塊會升到 Mastered）＋回答前提示（STAR、停頓比 um 好、錄音不分享）。
## 錄音中（`evening-record.html`）
- 計時 1:42（`--font-size-timer`，300 字重）＋進度條到 3:00，2:00 處刻度＝建議長度。音量條（ec-level）＋停止鈕外環（ec-ring）。「重新開始」／「停止後送出」（Space）。rail：今天複習過的 3 個語塊與狀態；送出後步驟：逐字稿（30 秒內）→ 診斷與 Senior 版（30 秒內）；額度用完會保留錄音（D2b 畫面）。
## 診斷（`diagnosis.html`）｜AC-15（D0 決定 Q-34）
- 焦點卡：停頓 >2 秒 4、贅詞 9、每分鐘字數 96，各附上週平均。
- **手機**：三段切換「逐句對照（預設，上下排）／你的回答／Senior 版」，切換只換顯示，不換頁。
- **電腦**：左右雙欄＋欄標題，逐句對齊；標記 hover 有說明。
- 圖例：文法（波浪線）、贅詞（刪除線）、太口語（底色）、停頓（膠囊）、升級語塊（粗底線）。
- 標記可點：點一下（或 Tab＋Enter）在該句下方開說明（例「have　文法：have → had」），再點、按 ✕ 或 Esc 關閉；點擊範圍擴大到 48×48，字本身優先。電腦 hover 另有短提示。
- 不支援 `:has()` 的瀏覽器：切換列隱藏，固定顯示「逐句對照」（原逐字稿一定看得到）。
- 升級語塊清單（AC-16）：列出 3～5 個，標題「勾選要加入的語塊（最多 5 個）」，不強制最少；圓形勾選（電腦 1–5），主按鈕「加入明天的新卡（3）」即時計數。
## 跟讀改寫版（`retell.html`）→ 無稿重答（`retell-cue.html`）→ 結果（`result.html`）
- retell：TTS 播放 Senior 版全文（勾選的語塊粗底線）、再播一次、跟讀 3／3、「3 遍完成，可以切換到無稿提示模式」、「切換到無稿提示模式」（N）。
- retell-cue：題目＋計時＋只顯示勾選的大字語塊（編號）＋停止鈕（Space）。
- result（AC-18、AC-20、AC-21、AC-26）：「今天三段都完成了」＋連續 24 天（大數字）＋三段標示都是實心＋勾＋說明「早上 2／2 步、中午 25／25 張、晚上 3／3 步。」（D2b 第 2 批：中午只剩複習一步〔Q-41〕，和首頁同一天的資料一致；原本「中午・有跳過」的示範來自已移除的「手動新增」步驟。有進入但未全部完成的樣子仍在紀錄日曆與練習紀錄示範。）；目標語塊 2／3 講出（圖示＋文字＋點數，沒講到＝「這次沒講到，下次再試」）；Mastered 面板 49 個（+1）＋M2 刻度＋「『dug into』講出來了，升到 Mastered。」；和首答比（停頓 4→1、贅詞 9→3、每分鐘字數 96→104）；模型標示「診斷：Gemini・Gemini 3.5 Flash-Lite；語音轉文字：Groq・Whisper Large v3 Turbo」（AC-24，名稱照 ARCH §5.9.4「{供應商}・{模型}」）；「回今天」。「今天三段都完成了」出現在晚上的結果頁、且三段都完成時；首頁三段都完成的焦點卡沿用同一句（`index-evening-alldone.html`，已決定 PM 2026-12-02 B，見 `home.md` §2.1）。中午沒有結果頁。
## 結果頁的 M2 里程碑（`result-milestone.html`、`result-milestone-seen.html`、`result-milestone-60.html`）｜Hansheng 20:25 決定、AC-22 v1.4 刻度
- 何時：這次結果讓 Mastered 跨過 15 或 60。每個刻度只出現一次。
- 第一次（`result-milestone.html`，假資料 14→15）：Mastered 面板加金色細框，頂部是里程碑：刻線圖示＋「M2 第一個刻度」＋「Mastered 跨過 15 個」＋「M2 的目標是第 4 週 15 個。下一個刻度：第 12 週 60 個。」；下面照常是 15 個（+1）與 M2 刻度，15 的刻線變金色並由下往上長出。手機排在 streak 焦點卡之後；電腦在右欄最上面。
- 再次打開（`result-milestone-seen.html`）：一般 Mastered 面板，沒有里程碑，15 的刻線維持金色。兩頁之間有「原型示範」連結（只在原型）。
- 60（`result-milestone-60.html`）：「M2 第二個刻度／Mastered 跨過 60 個／M2 的目標是第 12 週 60 個，兩個刻度都過了。」
- 減少動態：不動，直接顯示最終畫面。
- 「只出現一次」怎麼記：不確定，交 Architect。
- 截圖：`shots/evening-*`、`shots/evening-record-*`、`shots/diagnosis-*`、`shots/retell-*`、`shots/retell-cue-*`、`shots/result-*`、`shots/result-milestone-*`、`shots/result-milestone-seen-*`。
