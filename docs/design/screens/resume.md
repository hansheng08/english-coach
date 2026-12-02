# 履歷與面試題（D-005，D2b 第 1 批）｜AC-11、AC-12、AC-13、NFR-04
原型：`resume-empty.html`（還沒上傳）、`resume-generating.html`（處理中）、`resume.html`（有履歷＋題目：短檔名、已移除電話與 Email）、`resume-long-name.html`（檔名較長，360 寬截斷）、`resume-pii-zero.html`（去個資計數全為 0）、`resume-pii-one.html`（只移除一類：地址）、`resume.html#del`（刪除確認，截圖檔名 `resume-del-*`）、`resume-deleted.html`（刪除完成）。設定列長檔名見 `settings-resume-long.html`。截圖：`shots/{resume-empty,resume-generating,resume,resume-long-name,resume-pii-zero,resume-pii-one,resume-del,resume-deleted,settings-resume-long}-*`。
依據：PRD AC-11（上傳英文履歷 PDF 或 DOCX，60 秒內產生 ≥ 15 題，自我介紹／行為題／技術題各 ≥ 3，每題標示引用的履歷經歷；新上傳的取代舊的）、AC-12（點「刪除履歷」→ 原檔與解析文字從雲端刪除，之後產生的題目不再引用，並顯示刪除完成）、AC-13（有履歷題只出履歷題，沒有時從題庫出題）、NFR-04（只供本人練習；送 AI 前移除電話、Email、地址；可刪除）；ARCHITECTURE §3 `resume`／`question` 表、§4.9 第 4 點（刪除＝先 retire 履歷題、再刪 `resume`、再刪 Storage）、§5.1 `POST /resume`（≤ 60 s）／`DELETE /resume`（≤ 5 s）、§7（瀏覽器端解析＋去個資，原檔放私有 bucket）、§4.21（`file_name` 為清理後的原始檔名 basename、`pii_removed` 為 `{ phone, email, address }`；T-036、ADR-020 決定 5）。

## 1. 狀態
| 狀態 | 內容 | 原型 |
|---|---|---|
| 還沒上傳 | 虛線框上傳區：上傳圖示＋「上傳英文履歷」＋「PDF 或 DOCX。60 秒內產生至少 15 題面試題：自我介紹、行為題、技術題各至少 3 題，每題標出引用的經歷。」＋墨色「選擇檔案」（`<input type="file" accept=".pdf,.docx">`）。右欄：「晚上從內建面試題庫出題。上傳履歷後，晚上只出履歷題。」（AC-13）＋隱私說明 | `resume-empty.html` |
| 處理中 | 檔名（清理後的原始檔名，見 §3；此步還沒顯示去個資計數）＋三步清單：在這台裝置讀出文字 → 移除電話、Email、地址 → 產生面試題（完成＝實心勾、進行中＝金色圈）；右上「約 60 秒內」；「請留在這一頁；完成後這裡會換成題目清單。」；右欄說明換新履歷時舊的什麼時候被取代 | `resume-generating.html` |
| 有履歷 | 左＝題目清單，依三類分組（組標題＋題數），每題：英文題目＋引號圖示「引用：{經歷}」（`cited_experience`）。右欄＝目前的履歷：清理後的原始檔名（§3）、上傳日、格式，再一行去個資計數（§4）＋「換新履歷」（白底框）＋「刪除履歷」（`bad` 字的文字按鈕）＋「換新履歷會取代舊的，舊題目不再出現。」＋隱私說明 | `resume.html`（短檔名＋混合計數）；`resume-long-name.html`；`resume-pii-zero.html`；`resume-pii-one.html` |
| 刪除確認 | 底部 sheet（電腦置中卡）：「刪除履歷？」＋「會從雲端刪除履歷原檔和解析出的文字。之後產生的題目不再引用這份履歷。」＋「已經練過的紀錄會保留。沒有履歷時，晚上改從內建題庫出題。」＋紅底「刪除履歷」＋「取消」 | `resume.html#del` |
| 刪除完成 | 回到「還沒上傳」，上方綠色狀態列（`role="status"`）：**履歷已刪除**　原檔和解析文字都已從雲端刪除。（AC-12「顯示刪除完成」） | `resume-deleted.html` |

- 刪除中：sheet 內紅按鈕改「刪除中…」、disabled。失敗時 sheet 內顯示表單訊息（`.alert`）「沒有刪除成功，再試一次。」（ARCH §4.9：第 1 步成功、第 2 步失敗是安全的中間狀態，重試即可）。
- 產生失敗：用錯誤卡（`errors.md`），原因照 §5.0.4 範本；保留舊履歷與舊題目（新的沒成功就不取代）。
- 檔案不對（不是 PDF／DOCX、讀不出文字）：上傳區下方欄位訊息「只能上傳 PDF 或 DOCX」／「這個檔案讀不出文字，換一個檔案再試」。
- 新元件：`.drop`（上傳區）、`.filecard`、`.qcat`／`.qlist`（題目分組）、`.steps3`（處理步驟）、`.btn-danger`（紅底按鈕，文字用 `bg` 色，淺深都 ≥4.5:1）、`.txt-danger`。



## 2. 入口（已決定：Hansheng，隨 #93 合併）
- 履歷不是底部分頁。兩個入口：①設定頁的「履歷」列（`settings.html#resume`，列出檔名與題數）；②還沒有履歷時，晚上題目卡的引用列改成「內建題庫的題目」＋連結「上傳履歷，改練你自己的題目」（金色底線字，≥48px）→ `resume-empty.html`（原型 `evening-noresume.html`，截圖 `shots/evening-noresume-*`）。有履歷時，晚上題目卡的「引用你的履歷」也可連過來。原型的返回列先回「今天」。

## 3. 清理後的檔名（T-036，ARCH v1.14 §4.21）

**顯示清理後的原始檔名**，不改成通用名（例如一律 `resume.pdf`）。Architect 建議顯示原始檔名；PRD／ARCH 沒有要求改成通用名。資料是 `getResume().fileName`，也就是 `sanitizeResumeFilename` 過後的 **basename**（不含路徑；長度已在契約層上限 200 個 UTF-8 字元，並盡量保留副檔名）。Storage 路徑不含原始檔名，也不把檔名送給 LLM（§5.8.6）。

**出現位置與用字**：畫面只放檔名本身，不加「檔名：」之類前綴。

| 位置 | 用字／結構 | 原型 |
|---|---|---|
| 履歷頁「目前的履歷」卡（`.filecard` 的 `.fn`） | `{fileName}`；下一行「{月/日} 上傳・{PDF 或 DOCX}」 | `resume.html`（假資料 `Hansheng_Resume_2026.pdf`、`11/20 上傳・PDF`） |
| 處理中頁同一張檔案卡 | 同一檔名；下一行「剛剛選取・{PDF 或 DOCX}」；此步不列去個資計數 | `resume-generating.html` |
| 設定頁「履歷」列副標 | `{fileName}・{題數} 題`（既有格式，例「Hansheng_Resume_2026.pdf・16 題」） | `settings.html`；長檔名：`settings-resume-long.html` |

換新履歷後，檔名與計數一併換成這一次的（§4.21）。還沒上傳或已刪除時，這兩處都不顯示檔名。

**360 寬怎麼截斷**（顯示規則；契約層 200 字元截斷是另一件事，顯示前檔名已清理完）：

- 單一列，不換行。主體（去掉最後一個副檔名 `.pdf`／`.docx` 的那一段）超出時用省略號截斷（`text-overflow: ellipsis`）；**副檔名始終露在右邊**。設定列同樣截斷主體，右邊的「・{題數} 題」與副檔名都不截。
- 1280 與其他寬度用同一規則，只是欄位較寬、較長的名字才會截到。
- 完整檔名放在 `title`，文字節點仍是完整檔名（讀屏讀得到全部）。
- 假資料長檔名：`Hansheng_Equipment_Control_Software_Engineer_Resume_2026_updated_final.pdf`（`resume-long-name.html`、`settings-resume-long.html`），在 360 寬可看出截斷、副檔名仍在。

不採用一律顯示 `resume.pdf`（ARCH 把這案留給 Designer；本版不採用）。

## 4. 去個資計數文案（T-036，ARCH v1.14 §4.21）

資料：`pii_removed`／`piiRemoved`，形狀與 T-035 `PiiCounts` 相同，**只有三類**：`phone`、`email`、`address`，各為 ≥ 0 的整數，計的是換掉的項目數（幾支電話、幾個 Email、幾個地址），不是字元數。Architect 建議只列出計數 > 0 的類別；現有 `resume.md` 與 NFR-04 的用字也是這三類。

**類別標籤與量詞**（只這三類，順序比照契約欄位：phone → email → address）：

| 欄位 | 標籤 | 量詞 | 有計數時的片段 |
|---|---|---|---|
| `phone` | 電話 | 支 | `{n} 支電話` |
| `email` | Email | 個 | `{n} 個 Email` |
| `address` | 地址 | 個 | `{n} 個地址` |

標籤用 NFR-04／ARCH 的「電話、Email、地址」（Email 維持拉丁文，不改成「電子郵件」）。量詞：ARCH 寫「幾支電話、幾個 Email、幾個地址」；既有履歷卡也是「2 支電話」「1 個 Email」。

**格式**：

- 有至少一類 > 0：開頭「已移除 」，只拼計數 > 0 的片段，中間用頓號「、」。不加句號。例：`phone=2, email=1, address=0` →「已移除 2 支電話、1 個 Email」（`resume.html`、`resume-long-name.html`）。
- **只有一類 > 0**：同一句，只有那一個片段，沒有頓號。例：`address=3`，其餘為 0 →「已移除 3 個地址」（`resume-pii-one.html`）。
- **三類都是 0**：不寫「已移除 0 支…」。用既有一句「沒有找到電話、Email、地址」（列出三個類別名稱，不用量詞）（`resume-pii-zero.html`）。來源：原 `resume.md`、ARCH §4.21 把這句交給畫面稿。

這一行只出現在有履歷的「目前的履歷」卡（檔名與「上傳・格式」下面）。處理中、還沒上傳、已刪除都不寫計數。設定列只寫檔名與題數，不寫去個資計數。

## 已決定（PM 2026-11-27，§15.6 對照）
- 送 AI 前**不**加強制預覽去個資文字的步驟；改在履歷卡顯示移除了幾項（一行，假資料「已移除 2 支電話、1 個 Email」）。

## 已決定（本單 T-036，2026-12-02）
- 顯示清理後的原始檔名（basename），不改成通用 `resume.pdf`（Architect 建議顯示原始檔名；ARCH §4.21）。
- 360 寬（及其他寬度）單一列截斷主體、副檔名留在右邊；完整檔名在 `title` 與文字節點。
- 去個資計數只列 > 0 的類別（Architect 建議）；標籤與量詞為「n 支電話／n 個 Email／n 個地址」；全為 0 時寫「沒有找到電話、Email、地址」；只有一類時不加頓號。

- 題目清單與晚上題目卡**都不顯示**「被問過幾次」（幕僚長 2026-11-27 決定；PM：AC-13 只用次數排序，AC-11／AC-22 不要求顯示，PRD 不改）。晚上題目卡原本的「（被問過 0 次）」已拿掉（`evening.html`、`evening-record.html`）。

## 不確定
1. ~~入口~~ 已決定，見 §2。
2. 處理中能不能離開頁面：`POST /resume` 是一次請求（≤ 60 s），離開可能中斷；原型寫「請留在這一頁」→ TechLead（T-036）。
3. 舊履歷題在換新履歷後是否還出現在練習紀錄（紀錄保留，題目標 retired）→ 設計假設：紀錄照常顯示舊題目 → TechLead 確認。
4. ~~題目清單要不要顯示「被問過幾次」~~ 已決定：不顯示（見「已決定」）。
5. ~~是否顯示原始檔名、是否只列計數 > 0 的類別~~ 已決定，見 §3、§4（本單採用 Architect 建議）。
6. 截斷時是否必須露出副檔名：ARCH §4.21 的「盡量保留副檔名」寫的是契約層 200 字元截斷，不是 360 寬的顯示。本版顯示規則讓 `.pdf`／`.docx` 留在右邊；若只要末端省略（副檔名可能被吃掉）→ PM。
7. 「地址」用字：NFR-04 與 ARCH 都寫「地址」，本版不改成「住址」或其他詞。ARCH 曾說若 Designer 要調整「地址」用字可另定 → 若要改詞交 PM。
