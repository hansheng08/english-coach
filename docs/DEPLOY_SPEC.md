# DEPLOY_SPEC：正式環境部署規格與 Hansheng 操作步驟

- 擁有者：SRE｜版本：v1.4（2026-12-03；本版更正：PR #206 已於 2026-12-02 20:45（Asia/Taipei）合併。§6.1 內容與 v1.3 相同：依 ARCHITECTURE v1.23 §4.14.6，條件 ② 改讀 `supabase functions list`、補上 T-061b 提前套用的恢復步驟、凍結欄位改為四欄）｜任務單：`docs/tasks/O-037.md`｜依據：ARCHITECTURE §7.1、§4.12.3、§4.14.6、§9.1.1、§13；ADR-010 決定 1；ADR-009 修訂 2；憲章 v7 §0.1、§9（G4）、§15.5
- **前置條件（硬性）**：本文件可以先合併，但第 2 階段（真正部署）要等 MVP 產品任務單全部完成（預計 12/5～12/8），而且 `[G4]` PR 由 Hansheng 合併之後才執行。第 1 階段（開帳號、拿金鑰、提早驗證 ADR-009 (2)）Hansheng 已於 2026-11-30 21:12、21:58 核准。
- **已決定（決定者 Hansheng，2026-11-30 21:58，幕僚長轉達）**：①Pages 正式前端關閉自動正式部署，G4 後用 Deploy Hook 發佈 ②正式網址不加 Cloudflare Access ③目前由 Hansheng 用 Supabase CLI 手動發佈，自動發佈另開 O 單（編號：待開），§8 的三個 GitHub secret 名稱現在不設 ④帳號建好後先部署 `api` 一次並打 health，提早驗證 ADR-009 (2)（H-E）。
- **金鑰規則**：金鑰只由 Hansheng 本人取得、保存、貼上。本文件只寫「名稱」和「用途」，沒有任何值。任何 Bot 都不得索取、碰觸、轉貼或寫進文件。不要把金鑰貼進任何聊天室、Issue、PR 或 commit。

## 0. 誰做什麼
| 角色 | 做什麼 | 不做什麼 |
|---|---|---|
| Hansheng | 開帳號、拿金鑰、在各網站貼上 secret、在自己電腦執行部署指令、建立 Cloudflare Pages 正式專案、合併 `[G4]` PR | 不把金鑰給任何 Bot |
| SRE | 維護本文件與 O-037；發佈時建立 `release/<版本>` 分支與發佈說明、開 `[G4] <版本>` PR | 不碰任何帳號或金鑰；不登入 Hansheng 的 Supabase、Cloudflare、Google、Groq、Azure |
| 幕僚長 | 轉交、推分支、開 PR、收 Hansheng 的「完成」回報 | 不收金鑰 |
| Claude Code | 本單不派工 | — |

## 1. 名詞小辭典（第一次看到就查這裡）
- **Supabase 專案**：放資料庫、登入、檔案和後端程式的雲端空間；本 App 的後端全部在這裡。
- **Edge Function（邊緣函式）**：放在 Supabase 上、被網頁呼叫的小段後端程式；本 App 有 `api`、`daily-prep`、`purge-audio` 三支。
- **secret（秘密設定）**：只有後端讀得到的設定值，例如 AI 服務的金鑰；網頁和 repo 都看不到。
- **Vault（保險箱）**：Supabase 資料庫裡加密存放秘密的地方；排程用它取得呼叫後端所需的資料。
- **migration（資料庫遷移檔）**：repo 裡一個個依序執行、用來建立資料表的檔案。
- **CLI（命令列工具）**：在「終端機」（Windows 的 PowerShell、Mac 的「終端機」App）輸入文字指令來操作的程式。
- **publishable key（公開金鑰）**：可以放進網頁的 Supabase 金鑰，安全靠資料庫權限規則。**secret key（秘密金鑰）**：可繞過權限規則，只能放後端。
- **Cloudflare Pages**：把網頁檔案放上網、給一個網址的託管服務（你已用它做原型預覽）。
- **Deploy Hook（部署掛鉤）**：Pages 給你的一個秘密網址，對它送出請求就會重新建置網站；要當成密碼保管。
- **Origin（來源網址）**：網址裡「https://網域」那一段，不含路徑；後端只接受名單內來源的瀏覽器呼叫（這個機制叫 CORS）。
- **G4**：發佈關卡；Hansheng 在 GitHub 合併 `[G4] <版本>` PR 就是核准發佈。
- **回滾**：發佈出問題時，回到上一個能用的版本。

## 2. 名稱總表（只有名稱，沒有值）
| 名稱 | 放在哪裡 | 誰設 | 用途（ARCHITECTURE §7.1、ADR-010） | 秘密？ |
|---|---|---|---|---|
| `GEMINI_API_KEY` | Supabase → Edge Function Secrets | Hansheng | Gemini（AI 生成）；必須是**沒有連結帳單**的專案的金鑰（ADR-003） | 是 |
| `GROQ_API_KEY` | Supabase → Edge Function Secrets | Hansheng | Groq 語音轉文字 | 是 |
| `AZURE_SPEECH_KEY` | Supabase → Edge Function Secrets | Hansheng | Azure 發音評分與 TTS（F0 免費層） | 是 |
| `AZURE_SPEECH_REGION` | Supabase → Edge Function Secrets | Hansheng | Azure 資源的地區代號（小寫英文，例如 ADR-010 舉的 japaneast） | 否，但跟著資源走 |
| `APP_ALLOWED_ORIGINS` | Supabase → Edge Function Secrets | Hansheng | 允許呼叫後端的前端來源；MVP 只放正式前端的 Origin 一個 | 否（不寫進 repo） |
| `GEMINI_PAID_API_KEY` | **不設定**（MVP） | — | 付費備援，MVP 不用 | — |
| `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEYS`、`SUPABASE_SECRET_KEYS` | Supabase 自動提供 | 沒有人設 | 後端自動讀；自訂名稱不得以 `SUPABASE_` 開頭 | — |
| `project_url` | Supabase → Vault | Hansheng | 排程呼叫後端用的專案網址（ARCHITECTURE §4.12.3） | 視為不公開 |
| `secret_key` | Supabase → Vault | Hansheng | 排程呼叫 `daily-prep`、`purge-audio` 用的秘密金鑰 | 是 |
| `VITE_DATA_MODE` | Cloudflare Pages 正式專案 → 環境變數 | Hansheng | 固定填 `supabase`（ARCHITECTURE §9.1.1） | 否 |
| `VITE_SUPABASE_URL` | Cloudflare Pages 正式專案 → 環境變數 | Hansheng | 前端連的 Supabase 專案網址 | 否（不寫進 repo） |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Cloudflare Pages 正式專案 → 環境變數 | Hansheng | 前端用的公開金鑰 | 可公開，仍不寫進 repo |
| `NODE_VERSION`、`PNPM_VERSION` | Cloudflare Pages 正式專案 → 環境變數 | Hansheng | 建置工具版本，與 O-022 相同（24、12.21.0） | 否 |
| GitHub Actions secrets | **目前不需要也不設** | — | 已決定手動發佈；自動發佈接線 O 單（編號待開）見 §8 | — |

## 3. 要建立的資源
1. Supabase Free 專案一個（正式環境）。
2. Google AI Studio 的 Gemini 金鑰一把（免費、不連帳單）。
3. Groq 金鑰一把。
4. Azure Speech F0（免費）資源一個。
5. Cloudflare Pages「正式前端」專案一個（建議名稱 `english-coach-app`；和只用假資料的 `english-coach-web` 分開）。只有 Hansheng 操作。
6. 你自己電腦上的 Supabase CLI（第 1 階段最後的提早驗證開始用）。

## 4. 第 1 階段：開帳號、拿金鑰、提早驗證（現在可做）
每一把金鑰拿到後**立刻存進你的密碼管理器**（例如 1Password、Bitwarden、瀏覽器密碼庫），名稱照 §2 的寫法，之後要用時從那裡複製。有些網站只顯示一次。

### H-1 Supabase 專案
1. 到 Supabase 官網登入（可用 GitHub 帳號），按 New project。
2. Organization 選免費方案（Free）。出現付款或信用卡畫面就停下，告訴幕僚長，不要填。
3. Project name 自己取；Region（主機所在地區）選離台灣近的，例如 Northeast Asia (Tokyo)。
4. Database Password 按產生，**存進密碼管理器**（第 2 階段連資料庫要用）。按 Create。
5. 等專案建好後，到 Settings → Infrastructure（或專案首頁）看 Postgres 版本；若不是 17，停下回報（本機與 CI 都用 17）。
6. 記下 Settings → General 的 Project ID（專案代號，一串英文字）；它不是秘密，但不要貼到公開地方。
7. 到 Settings → API Keys：確認有一把 publishable key 和一把 secret key。secret key 要找名稱是 `default` 的那一把（後端讀的是 `default`）；若沒有 `default`、或畫面只有舊的 anon／service_role，停下回報，不要自己建。

### H-2 Supabase 登入設定
1. Authentication → Sign In / Providers：把 **Allow new users to sign up** 關掉（關閉註冊，只有你一個帳號，Q-01）；**Allow anonymous sign-ins** 也保持關閉。按 Save。
2. Authentication → Users → Add user → Create new user：填你的 email 和一組新密碼（存進密碼管理器），勾 **Auto Confirm User**（不用收確認信），按 Create user。
3. Site URL、Redirect URLs 等第 2 階段有正式前端網址再設（H-12）。

### H-3 Gemini 金鑰
1. 登入 Google AI Studio → 左側 API keys → Create API key。
2. 選（或新建）一個**沒有設定帳單**的專案。畫面若要你 Set up billing，不要按（ADR-003：不得連帳單）。
3. 複製金鑰，存成 `GEMINI_API_KEY`。

### H-4 Groq 金鑰
1. 登入 GroqCloud Console → API Keys → Create API Key，名稱可寫 english-coach-prod。
2. 複製金鑰（可能只顯示一次），存成 `GROQ_API_KEY`。

### H-5 Azure Speech（F0）
1. 註冊 Azure 免費帳號。Azure 註冊本身可能要求信用卡驗證身分，是否填由你決定；**之後任何「升級為隨用隨付（Pay-as-you-go）」都不要按**。
2. Azure 入口網站 → Create a resource → 搜尋 Speech → 選 Microsoft 的 Speech → Create。
3. Resource group 新建一個；Region 選一個（ADR-010 舉例 japaneast）；Pricing tier 選 **Free F0**（一個訂閱只能有一個 F0）。
4. Review + create → Create → Go to resource → 左側 Resource Management → Keys and Endpoint。
5. 複製 KEY 1 存成 `AZURE_SPEECH_KEY`；把 Location/Region 的小寫代號存成 `AZURE_SPEECH_REGION`。

### H-E 提早驗證 ADR-009 (2)（Hansheng 2026-11-30 21:58 核准；H-1 到 H-5 做完後）
目的：確認後端程式上傳到 Supabase 時，會一起帶上共用的 contracts 套件。只上傳 `api` 這一支，不動資料庫、不設任何 secret。
1. 照 Supabase 官方 CLI 安裝說明，在你的電腦安裝 Supabase CLI，版本盡量與 CI 相同（目前 3.2.0，見 `.github/workflows/ci.yml` 的 `SUPABASE_CLI_VERSION`）。
2. 用 git 取得 `hansheng08/english-coach` 最新的 main，在終端機進到 repo 資料夾。
3. 依序輸入下面三行（`<專案代號>` 換成 H-1 第 6 步的 Project ID）：
```
supabase login
supabase link --project-ref <專案代號>
supabase functions deploy api --use-api
```
4. `login`：會開瀏覽器請你按同意，CLI 會把登入憑證存在你電腦的系統鑰匙圈。`link`：若問資料庫密碼，從密碼管理器貼上（畫面不會顯示），也可以直接按 Enter 略過；官方說明密碼只用來額外檢查資料庫設定。`--use-api`：在 Supabase 伺服器端打包，你的電腦不用裝 Docker。
5. 用瀏覽器打開：`https://<專案代號>.supabase.co/functions/v1/api/health`。
6. **通過**：看到一段文字，裡面有 `unauthenticated`（因為沒登入）。這代表程式成功載入，部署包有帶上 contracts。
7. **停下**：第 3 步部署失敗（例如找不到 `@english-coach/contracts`），或第 5 步看到 500、找不到模組。停下回報，依 ADR-009 備案由 Architect 與 Claude Code 另開單把 contracts 搬到 `supabase/functions/_shared/`；你不用自己修。CLI 說不認得 `--use-api`，也停下回報。
8. **不要執行** `supabase db push`。原因：①health 不需要資料庫：沒登入的請求在第一步檢查就被擋下，不查任何資料表；Supabase 網址與金鑰由平台自動提供。②提早套用會有副作用：現有 migration 會建立兩個每天執行的排程（台北 03:30、05:00），Vault 還沒設，所以每天都會失敗留紀錄；種子資料會先寫進正式資料庫；正式資料庫會記下已套用的版本，若 MVP 期間這些 migration 再被修改，G4 時會對不上而卡住；也等於沒經 G4 就先發佈一部分。
9. 部署好的 `api` 留著即可：每條路由都要登入，而註冊已關閉（H-2），不會被別人使用；第 2 階段會用新版覆蓋。

做完第 1 階段：告訴幕僚長「第 1 階段完成」、各網站有沒有出現付款畫面、H-E 是「通過」還是「停下」。**不要附任何金鑰、網址或代號。**

## 5. 第 2 階段：正式部署（MVP 完成且 `[G4]` 合併後才做）
順序不要調換。每一步做完再做下一步；有任何紅字錯誤就停下，把錯誤訊息裡**不含金鑰的部分**截圖給幕僚長。

### H-6 在 Supabase 設定後端 secret
1. Supabase 專案 → 左側 Edge Functions → Secrets（官方稱 Edge Function Secrets 頁）。
2. 逐一新增：Key 填 §2 的名稱，Value 從密碼管理器貼上，按 Save。要新增的有 `GEMINI_API_KEY`、`GROQ_API_KEY`、`AZURE_SPEECH_KEY`、`AZURE_SPEECH_REGION`。
3. `APP_ALLOWED_ORIGINS` 等 H-11 拿到正式前端網址後再加。`GEMINI_PAID_API_KEY` 不要加。名稱以 `SUPABASE_` 開頭的不要加。

### H-7 準備 Supabase CLI
1. H-E 已裝好 CLI；若 CI 的 `SUPABASE_CLI_VERSION` 改過，換成同一版。
2. 用 git 取得最新 main（`[G4]` 合併後的版本），在終端機進到 repo 資料夾。

### H-8 部署資料庫與後端程式
在 repo 資料夾的終端機依序輸入（`<專案代號>` 換成 H-1 第 6 步的 Project ID）：
```
supabase login
supabase link --project-ref <專案代號>
supabase db push --dry-run
supabase db push
supabase functions deploy --use-api
```
- `login` 會開瀏覽器請你同意；`link` 會問資料庫密碼（從密碼管理器貼上，畫面不會顯示）。
- `--dry-run`（試跑）只列出將執行的 migration、不真的改；確認清單後才執行下一行。
- `functions deploy --use-api` 會上傳全部三支函式，打包方式與 H-E 相同。若找不到 `@english-coach/contracts`，停下回報（ADR-009 (2) 失敗，見 H-10）。

### H-9 設定 Vault（排程用）
1. Supabase → Integrations → Vault（若選單不同，找 Vault 或 Secrets 字樣的頁面；找不到就停下回報）→ Add new secret。
2. 名稱 `project_url`，值是你的 Supabase 專案網址（Settings → API Keys 或 Connect 視窗顯示的那個以 https 開頭的網址）。
3. 名稱 `secret_key`，值是 H-1 第 7 步那把名稱 `default` 的 secret key。
4. 不要用 SQL Editor 存，以免金鑰留在查詢紀錄裡。

### H-10 後端健康檢查與 ADR-009 (2) 再確認（H-E 已先驗證一次）
1. 用瀏覽器打開：`https://<專案代號>.supabase.co/functions/v1/api/health`。
2. 預期看到一段文字，裡面有 `unauthenticated`（因為沒登入）。這代表後端程式成功載入，也證明部署包有帶上共用的 contracts 套件（ADR-009 (2) 通過）。
3. 若是部署失敗、或打開後是 500／找不到模組：停下回報。依 ADR-009 備案，由 Architect 與 Claude Code 另開單把 contracts 搬到 `supabase/functions/_shared/`；你不用自己修。

### H-11 Cloudflare Pages 正式前端（只有你操作；任何 Bot 不碰你的 Cloudflare）
1. 照 O-020 步驟 2 的方式（GitHub App 只授權 `hansheng08/english-coach`）新建 Pages 專案，名稱建議 `english-coach-app`。
2. 建置設定：Build command `pnpm install --frozen-lockfile && pnpm --filter web build`；Build output directory `apps/web/dist`；Root directory 留預設；正式分支 `main`（與 O-022 相同）。
3. 環境變數（Production）：`VITE_DATA_MODE` = supabase；`VITE_SUPABASE_URL` = 你的專案網址；`VITE_SUPABASE_PUBLISHABLE_KEY` = H-1 的 publishable key；`NODE_VERSION` = 24；`PNPM_VERSION` = 12.21.0。
4. Save and Deploy。成功後記下正式網址（`https://<專案名稱>.pages.dev`）。
5. Settings → Build → Branch control：**關掉** Enable automatic production branch deployments（已決定：之後只有 G4 後用 Deploy Hook 發佈）；Preview branch 選 None。正式網址不加 Cloudflare Access（已決定）。
6. Settings → Build → Add deploy hook：名稱 release-main、分支 `main`。把產生的網址存進密碼管理器，名稱 PAGES_DEPLOY_HOOK（它等於密碼）。
7. 回到 H-6 的頁面新增 `APP_ALLOWED_ORIGINS`，值是第 4 步的正式網址（只到網域，結尾不要斜線）。

### H-12 Supabase 登入網址
Authentication → URL Configuration：Site URL 填 H-11 的正式網址；Redirect URLs 加同一個網址（不要用萬用字元）。按 Save。

### H-13 實際使用驗收（手機 Android Chrome＋電腦 Chrome）
1. 打開正式網址，用 H-2 的帳號登入，手機與電腦都要成功。
2. 走一次早上卡片、跟讀錄音、晚上回顧；設定頁的供應商用量應該有次數、沒有「未設定」。
3. 某個功能顯示「未設定」：代表該 secret 名稱拼錯或沒存，回 H-6 檢查名稱。

### H-14 隔天早上確認排程
台北 05:00 備料、03:30 清錄音（ARCHITECTURE §4.12.3）。隔天打開 App 應已備好今天內容。也可在 Supabase → Integrations → Cron 看 job 的執行紀錄是否成功；失敗就截圖（不含金鑰）回報。

做完第 2 階段：告訴幕僚長「第 2 階段完成」、正式前端已上線、H-10／H-13／H-14 是否都通過。**不要附金鑰、Deploy Hook 網址或專案代號。**

## 6. G4 發佈流程與清單
1. 前置：MVP 產品任務單在 `docs/TASKS.md` 都是「完成」；main 最新 commit 的 `ci-ok` 綠燈；第 1 階段已完成。
2. SRE 從最新 main 建 `release/<版本>`（第一版建議 v0.1.0），新增 `docs/releases/<版本>.md`：版本號、變更紀錄（列出包含的任務單）、本節清單、§7 回滾步驟。開 PR，標題 `[G4] <版本>`。
3. `[G4]` PR 的 `ci-ok` 綠燈；Hansheng 合併＝核准發佈。
4. 發佈執行：目前**沒有**自動發佈 workflow（§8），所以由 Hansheng 在自己電腦照 H-6～H-14 執行（第一版）；之後的版本用 H-8（只有變更的部分）＋觸發 Deploy Hook 重建前端：在終端機輸入 `curl -X POST "<從密碼管理器貼上 Deploy Hook 網址>"`。
5. 發佈清單（每版都勾）：□ G4 已合併 □ `db push --dry-run` 清單符合變更紀錄 □ 若本次會套用 T-061a 或 T-061b，已照 §6.1 檢查順序（T-061b 未確認上線前不得出現在 dry-run 清單裡） □ `db push` 成功 □ `functions deploy` 成功 □ health 回 `unauthenticated` □ 前端部署成功 □ 手機與電腦登入成功 □ 設定頁沒有「未設定」 □ 隔天排程成功。

### 6.1 T-061a／T-061b 發版順序（ARCHITECTURE v1.23 §4.14.6；依據 PR #206，已合併）
T-061b 的第二支 migration（check ③）一定要等 T-061a 已合併、已部署、且新版已確認在線之後才能套用。這條同時約束「合併到 main」和「`db push`」：`db push` 會套用 main 上所有尚未套用的 migration，所以第二支不得與第一支同時存在於 main。

**為什麼：** 新的 Edge Function 會寫這四欄（`noon_prepared_at`、`noon_claimed_at`、`noon_failure`、`noon_fallback_reason`；v1.23 把第四欄併進同一支 T-061a migration，`daily_plan` 19→23），所以第一支（建欄與 check ①②④⑤）必須先於函式部署。舊的 Edge Function 寫 `ready` 時不帶 `noon_prepared_at`；若 check ③ 先於新函式存在，`complete()` 會回資料庫錯誤 `23514`，當天計畫都無法變成 `ready`。

**檔名（由任務單固定，見 ARCHITECTURE §4.14.6）：**
- T-061a 第一支：`20261202184117_daily_plan_noon_lease.sql`（四欄、check ①②④⑤）
- T-061b 第二支：`20261202192634_daily_plan_noon_ready_check.sql`

**部署順序（CI 綠燈後由 Hansheng 手動，與 ARCHITECTURE §4.14.6、§13 相同）：**
1. `supabase db push`（當時 main 上只應有 T-061a 的第一支，還沒有第二支）。
2. `supabase functions deploy --use-api`（至少部署 `api` 與 `daily-prep`）。
3. 確認新版已在線（下面兩個條件滿足**任一**即可）。
4. 確認之後，才合併 T-061b，再開下一次 `[G4]`，再 `supabase db push` 套用第二支。

**「新版已在線」的確認方法（條件原文出自 ARCHITECTURE §4.14.6；滿足任一即可）：**

條件 ①：部署之後，正式專案的 `daily_plan` 出現至少一列 `status = 'ready' and noon_prepared_at is not null`（代表新的 `complete()` 已寫入凍結標記）。v1.23 多了第四欄 `noon_fallback_reason`，但此條件仍只看凍結標記，查詢不必改。查法：在 Supabase 打開 Table Editor 的 `daily_plan`，篩選這兩個欄位；或在 SQL Editor 只讀查詢下面這段（結果至少為 1 即通過）。還沒有任何計畫變成 `ready` 時，此條件不成立，改看條件 ②，或等出現一列後再確認。不要把查詢結果貼到聊天。
```
select count(*) from daily_plan
where status = 'ready' and noon_prepared_at is not null;
```

條件 ②：`api` 與 `daily-prep` 的部署時間都晚於 T-061a 合併到 main 的時間（合併時間看 GitHub 上 T-061a 的 PR）。讀法必須對齊現況發佈管線：發佈是 Hansheng 用 Supabase CLI 手動 `supabase functions deploy`（沒有自動發佈 workflow），因此不要用 `gh run list` 或 Actions 的 run。改在已連結專案的終端機執行 `supabase functions list`，或到 Dashboard 的 Edge Functions 對應畫面，讀 `api` 與 `daily-prep` 的更新時間／版本；兩者都晚於 T-061a 的合併時間即通過。不要把輸出貼到聊天。

**順序錯了的影響：** 若 T-061b 提前套用（check ③ 已在線、Edge Function 仍是舊的 `complete()`）：舊的 `complete()` 寫 `ready` 而不帶 `noon_prepared_at`，會整天回 `23514`，當天計畫都無法變成 `ready`。

**若已提前套用（恢復步驟，依據 ARCHITECTURE v1.23 §4.14.6）：** 立即停下，不要再套用其他 migration，也不要手動改列或自行刪除 check。然後依序：
- **(a)** 若 T-061a 的函式還沒上線，立即部署 `api` 與 `daily-prep`（`supabase functions deploy api daily-prep --use-api`）。新的 `complete()` 會寫凍結標記，之後不再觸發 `23514`。
- **(b)** 若不能立刻部署新函式：由 TechLead 開單，經 G3、G4 再發佈一支**向前**的 migration，只拿掉 check ③（不改寫已套用的歷史、不做 down、不手動改表）。時間戳記由該任務單固定，必須晚於 `20261202192634`、非整點；本節不預留號碼。函式上線後再以新的 check ③ migration 加回（等同 T-061b 的約束，另開單）。
受影響的計畫：租約過期後，`POST /plan/today` 會 reclaim 再備料；05:00 已失敗的使用者再跑一次 `daily-prep` 補做。中午名單若還沒凍結，使用者仍可按「重試」走 `/noon/today`（中午不依賴計畫變成 `ready`）。

執行第 1～4 步前後，告訴幕僚長「T-061a 已確認在線（條件 ① 或 ②）」或「已停下／已走恢復步驟 (a) 或 (b)」，不要附查詢結果、網址或金鑰。

## 7. 回滾
| 出問題的部分 | 怎麼回到上一版 |
|---|---|
| 前端 | Cloudflare Pages → 專案 → Deployments → 上一個成功的正式部署右邊的 ⋯ → Rollback to this deployment（官方 Rollbacks 頁）。 |
| 後端程式 | 用 git 切到上一個 `[G4]` 合併的 commit，再執行一次 `supabase functions deploy`。 |
| 單一 AI 供應商出錯或金鑰外洩 | 到該供應商主控台作廢那把金鑰、建新的，回 H-6 覆蓋同名 secret（不用重新部署）。暫時停用：刪掉該 secret，該功能會顯示「未設定」，其他功能照常。 |
| 排程失控 | Supabase → Integrations → Cron 把該 job 停用；之後由 SRE／Architect 開單處理。 |
| 資料庫 | migration 只能往前，**沒有自動倒退**。第一版（還沒有真資料）若失敗：停下回報，由 Hansheng 決定是否重設正式資料庫。之後的版本：由 TechLead 開修正 migration 單，經 G3、G4 再發佈；不要手動改資料表。 |
| T-061b 提前套用（check ③ 已在、函式仍是舊版） | 影響見 §6.1：`complete()` 整天回 `23514`，當天計畫無法變成 `ready`。立即停下，不要手動刪 check 或改表。恢復先 (a) 立刻部署 T-061a 的 `api` 與 `daily-prep`；不行再 (b) 由 TechLead 開單，經 G3、G4 發佈向前 migration，只拿掉 check ③。細節見 §6.1。 |
| Supabase secret key 外洩 | Settings → API Keys 換新 secret key，接著更新 Vault 的 `secret_key`；仍需確認後端讀到的 `default` 是新的那把（見 §8 未驗證）。 |

## 8. 尚未接線與未驗證
- **自動發佈**：憲章 §9 寫「G4 合併後由 CI 自動發佈」，但目前 `.github/workflows/` 沒有發佈 workflow。已決定（Hansheng 2026-11-30 21:58）：接線前由 Hansheng 照 §6 第 4 點手動發佈；自動發佈另開 O 單接線，編號：待開。該單的提議（**現在不要設**）：GitHub 建 Environment `production`（只允許 main、需 Hansheng 核准），環境 secret 名稱 `SUPABASE_ACCESS_TOKEN`、`SUPABASE_DB_PASSWORD`、`SUPABASE_PROJECT_REF`（名稱參考 Supabase 官方 CI 範例，不在 ARCHITECTURE／ADR-010 內）；設定路徑為 GitHub → Settings → Environments → production → Add environment secret。CI 觸發 Deploy Hook 不在本單範圍，由該接線單提出並經 Hansheng 核准。
- 新專案的 secret key 是否一定叫 `default`、換 key 後 `SUPABASE_SECRET_KEYS.default` 指向哪一把：未驗證（H-1 第 7 步找不到就停）。
- Supabase 選單名稱（Vault、Cron、Infrastructure）以畫面為準：本文件只核對過 Edge Function Secrets、API Keys、URL Configuration、Sign In / Providers、Users 的官方說明。
- CLI 3.2.0 是否已有 `--use-api`：官方 CLI 參考有此旗標（不用 Docker、伺服器端打包），但沒寫起始版本；不認得就停下回報（H-E 第 7 步）。
- 正式專案的 pg_cron／pg_net 實際觸發、`getClaims` 驗證：第一次發佈時由 H-13、H-14 實測（ADR-010 驗證段）。
- Cloudflare Pages 能否用 pnpm 12 建置本 repo（ARCHITECTURE U-2）：以 O-022 的結果為準；O-022 尚未成功前，H-11 可能失敗，失敗就停下回報。
- Free 專案一段時間沒有使用可能被暫停；每日排程是否足以避免暫停：未驗證。
- Free 方案能否下載資料庫備份：未驗證；目前回滾策略不依賴備份。

## 9. 不要做的事
- 不要把任何金鑰、資料庫密碼、Deploy Hook 網址貼到聊天、GitHub、截圖或文件。截圖前先遮住。
- 不要按任何「升級付費」「Set up billing」「Pay-as-you-go」。
- 不要在 Supabase 新增以 `SUPABASE_` 開頭的 secret，不要設定 `GEMINI_PAID_API_KEY`。
- 任何 Bot 向你要金鑰、密碼或登入：拒絕，並告訴幕僚長。

## 10. 來源（2026-11-30 讀取）
- Supabase：CLI 參考（login、link、functions deploy）https://supabase.com/docs/reference/cli/supabase-link ；Edge Function secrets https://supabase.com/docs/guides/functions/secrets ；部署 https://supabase.com/docs/guides/functions/deploy ；API keys https://supabase.com/docs/guides/api/api-keys ；Vault https://supabase.com/docs/guides/database/vault ；排程 https://supabase.com/docs/guides/functions/schedule-functions ；登入設定 https://supabase.com/docs/guides/auth/general-configuration ；Redirect URLs https://supabase.com/docs/guides/auth/redirect-urls
- GitHub secrets（含 Environment）：https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets
- Cloudflare Pages：Branch control https://developers.cloudflare.com/pages/configuration/branch-build-controls/ ；Deploy Hooks https://developers.cloudflare.com/pages/configuration/deploy-hooks/ ；Rollbacks https://developers.cloudflare.com/pages/configuration/rollbacks/
- Gemini 金鑰與帳單：https://aistudio.google.com/docs/api-key 、https://aistudio.google.com/docs/billing ；Groq：https://console.groq.com/docs/quickstart ；Azure Speech：https://learn.microsoft.com/en-us/azure/ai-services/speech-service/get-started-text-to-speech
