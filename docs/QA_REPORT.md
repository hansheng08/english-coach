# QA_REPORT

QA 擁有的工作文件。每個進 QA 的 PR 追加一節，不覆寫舊內容（憲章 v4 §5）。

## PR #9：T-900 模式 C 試跑（2026-11-23 21:11 台北時間）

- PR：https://github.com/hansheng08/english-coach/pull/9（task/T-900，library PR，只驗單元層）
- head SHA：24a008cc4659b74b86294707af50c5730e122c8b
- CI run：https://github.com/hansheng08/english-coach/actions/runs/45180613771（pull_request，同 SHA，`## ci-ok: PASS`）
  - 略過、未驗證的 job：bundle、db、e2e
- QA 自跑（worktree /workspace/projects/english-coach-qa）：`pnpm install --frozen-lockfile`、typecheck、lint、arch（25 modules，0 violations）、`vitest run --no-cache`（Tests 251 passed (251)）、`pnpm check`，全部 exit 0；`git diff --name-only origin/main...HEAD` 只有 4 個範圍內的檔案。
- 結論：通過。AC-T900-1、AC-T900-2、AC-T900-3 通過。PR 留言：https://github.com/hansheng08/english-coach/pull/9#issuecomment-7102186092
  - AC-T900-2 的突變要求（改壞常數後測試失敗）是對照測試斷言判定的，沒有實際改程式重跑，因為 QA 不得修改產品程式。這類 AC 的做法待 Hansheng 決定。
- 缺陷：無。
- 待補驗 AC：無。

## PR #14：T-008 SrsSettingsSchema＋台北日期＋SRS 間隔（2026-11-23 22:34 台北時間）

- PR：https://github.com/hansheng08/english-coach/pull/14（task/T-008，library PR，只驗單元層）
- head SHA：3cd4cc1199fe9cebb3a499a288801645889c263a
- CI run：https://github.com/hansheng08/english-coach/actions/runs/45194764432（pull_request，同 SHA，`ci-ok` conclusion：success；完成於 2026-11-23 22:30:12 台北時間）
  - 略過、未驗證的 job：bundle、db、e2e
- QA 自跑（worktree /workspace/projects/english-coach-qa，當時 detached 於 origin/task/T-008，與 PR head 相同 SHA）：`pnpm install --frozen-lockfile`、typecheck、lint、arch（32 modules，0 violations）、`vitest run --no-cache --reporter=verbose`（Tests 300 passed (300)，15 files）、`pnpm check`，全部 exit 0。原始日誌在 /workspace/qa/english-coach-pr14/。`git diff --name-only origin/main...HEAD` 剛好 10 個範圍內的檔案，沒有範圍外檔案；當時 `git status --short` 無輸出。
- 交接單寫 TechLead Review 已核准，但 GitHub 上沒有 review 紀錄（reviews 與 review comments 皆空）。
- 結論：通過。AC-T8-1、AC-T8-2、AC-T8-3、AC-T8-4、AC-T8-5、AC-T8-6、AC-T8-7（M1～M7）、AC-T8-8 通過。
  - AC-T8-7 的 M1～M7 依幕僚長轉達的 Hansheng 決定，QA 未改程式，只對照 `docs/reports/T-008.md` 所貼的原始輸出核對（PR body 僅有摘要；PR 留言與 review comments 皆空）。每一條都有該次 `vitest run` 的 FAIL 測試名稱、AssertionError 與 EXIT 1；突變內容與 AC 描述相符，失敗的測試也對應到該突變會破壞的斷言。
  - M3：輸出有缺列（報告自行說明少貼 4 行 `::error`，並把 Isolate 那行拆成兩行），但 FAIL 名稱與斷言原文仍在，故仍判定可核對、通過。
  - M4 觀察（不當缺陷）：把上限 `365` 改成 `366` 時，只有 `rejects after_last_days 366` 失敗；`rejects step day 366`、`rejects forgot_days 366` 仍會被其他跨欄位規則擋下，所以沒有單獨鎖住這兩個欄位的 365 上限。Claude 報告的「決定紀錄」也寫了這點。
  - 各條沒有單獨的「還原後再跑一次通過」輸出，只有報告 #8 在全部還原後的 300／300、EXIT 0。
- 缺陷：無。
- 待補驗 AC：本單無。PRD AC-09 的設定頁儲存與答完後排程不在本單範圍。

## PR #17：T-012 domain/speech-metrics——停頓、贅詞、每分鐘字數（2026-11-24 00:12 台北時間）

- PR：https://github.com/hansheng08/english-coach/pull/17（task/T-012，library PR，只驗單元層）
- head SHA：1429f5dcb3af3c23d69f8df49db78f544882715a
- CI run：https://github.com/hansheng08/english-coach/actions/runs/45212275148（pull_request，同 SHA，`ci-ok` conclusion：success；完成於 2026-11-24 00:05:18 台北時間）
  - 略過、未驗證的 job：bundle、db、e2e
- QA 自跑（worktree /workspace/projects/english-coach-qa，當時 detached 於 origin/task/T-012，與 PR head 相同 SHA）：`pnpm install --frozen-lockfile`、typecheck、lint、arch（34 modules，0 violations）、`vitest run --no-cache --reporter=verbose`（Tests 326 passed (326)，16 files）、`pnpm check`，全部 exit 0。原始日誌在 /workspace/qa/english-coach-pr17/。`git diff --name-only origin/main...HEAD` 剛好 4 個範圍內的檔案（`docs/reports/T-012.md`、`packages/domain/src/index.ts`、`packages/domain/src/speech-metrics.test.ts`、`packages/domain/src/speech-metrics.ts`），沒有範圍外檔案；當時 `git status --short` 無輸出。`git diff --name-only 392fa39..HEAD` 剛好 2 個檔案（報告與測試），`speech-metrics.ts` 無變更。
- TechLead 第二輪核准留言存在：https://github.com/hansheng08/english-coach/pull/17#issuecomment-7106599945（2026-11-24 00:05:49 台北時間，作者 hansheng08），正文寫「TechLead Review：核准（head 1429f5d）」，涵蓋本 PR head。GitHub 上的 reviews 與 review comments 皆空（核准是 PR 留言，不是正式 Review 紀錄）。
- 結論：通過。AC-T12-1、AC-T12-2、AC-T12-3、AC-T12-4（M1～M5）、AC-T12-5、AC-T12F1-1、AC-T12F1-2、AC-T12F1-3、AC-T12F1-4、AC-T12F1-5、AC-T12F1-6、AC-T12F1-7、AC-T12F1-8 通過。
  - 突變類 AC 依幕僚長轉達的 Hansheng 決定，QA 未改程式，只對照 Claude Code 報告所貼輸出，並以 GitHub Actions execution artifact 核對。
  - AC-T12-4 的 M1～M5：對照第一輪 artifact（run 45205560119，`claude-execution-output-T-012-45205560119`）。每條突變內容與 AC 相符，指定測試失敗。報告貼文在去掉命令結尾的 `echo "exit $?"` 之後，M1～M4 與 artifact 逐字相符；M5 另外多 1 行空行（`14|` 之後），FAIL 名稱與「expected err, got ok」仍在。
  - AC-T12F1-1～5 的 X7、X8、X9、X19、X17、X12：對照 fix1 artifact（run 45210521082，artifact `claude-execution-output-T-012-fix1-45210521082`，id 14836776241）。該 run 的 metadata head SHA 是派工當下的 main `a6ef4f3`（任務單），但 execution 紀錄裡 `git switch task/T-012` 後 HEAD 是 `392fa39`，接著 commit `80252c1`、`1429f5d` 並 push，也就是產生本 PR head 的那次執行。Edit 內容與 AC 指定寫法相符；除 X12 外，報告 fenced 區塊與 artifact 的 `pnpm test` 輸出（去掉工具包裝行 `Exit code 1`）逐字相符。
  - X12 發現：報告 `docs/reports/T-012.md` 第 868 行把 vitest 截斷的原始字串 `() =…`（`=` 後面直接是 U+2026 `…`）重打成 `() =>…`（多了 1 個 `>`，U+003E）。這是整段貼文唯一的差異。artifact 本身顯示測試 `(AC-T12F1-5) keeps a trailing apostrophe when normalizing` 失敗（expected 0，received 1），突變為第 20 行 `/^[^a-z']+|[^a-z']+$/g` 改成 `/^[^a-z]+|[^a-z]+$/g`。依交接單「以 artifact 為準，不用因為這個擋合併」，本條仍判通過。
  - AC-T12-2 測試充分性：現有測試有鎖住「較長優先」（含 list 兩種順序，以及 fix1 把組成字也列入清單）、重疊候選不雙算、相鄰但不重疊的重複片語、以及 AC 寫到的大小寫／標點／空清單。等長片語在同一起點不會同時命中；等長但位置交疊的情況由 AC-T12F1-2 覆蓋。AC 沒有規定等長同位置的決勝規則。缺口（不列為缺陷，是否開 Q-xxx 由 Hansheng／幕僚長決定）：（1）較長命中之後、緊接著另一個較短贅詞（例如 `you know um`）沒有單獨斷言；（2）3 個字以上的片語也沒有測試（AC 例子只有 1 字與 2 字）。
- 缺陷：無。
- 待補驗 AC：本單無。

## PR #21：T-003 Supabase 骨架（2026-11-24 12:37 台北時間）

- PR：https://github.com/hansheng08/english-coach/pull/21 （`task/T-003` → `main`，library／後端骨架 PR，尚無前端 UI／CLI／E2E，依憲章 v5 §5 驗單元層與驗收條件）
- head SHA：`1a2ef4c4ded3241f9583f1e9d7a55e63080af29d`
- PR 觸發 CI run：https://github.com/hansheng08/english-coach/actions/runs/45326259235 （`pull_request`，同 head SHA，2026-11-24 12:25:10–12:27:33 台北時間，`ci-ok` conclusion：`success`）
  - 通過 job：`actionlint`、`secrets`（79 commits scanned，no leaks found，自測 3 項偵測通過）、`pushguard`、`detect`、`db`、`check`、`ci-ok`
  - 略過、未驗證的 job：`bundle`、`e2e`（另 `db` job 因尚未有 `supabase/tests` 略過 RLS 測試，屬 T-004 範圍）
  - 全 job 日誌（6,410 行）掃描結果：0 密鑰外洩
- QA 自跑（worktree `/workspace/projects/english-coach-qa`，detached 於 `origin/task/T-003`，head 與 PR 一致；Node v24.22.1、pnpm 12.21.0）：`pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm lint`、`pnpm arch`（45 modules，115 dependencies cruised，0 violations，高於基準 34 modules）、`pnpm vitest run --no-cache --reporter=verbose`（Test Files 21 passed (21)，Tests 402 passed (402)）、`pnpm check`（21／402），全部 exit 0。原始日誌存於 `/workspace/qa/english-coach-pr21/`。`git diff --name-only origin/main...HEAD` 剛好 27 個範圍內檔案，無越界變更，跑完後 `git status --short` 無輸出。
- TechLead Review 留言已確認存在：https://github.com/hansheng08/english-coach/pull/21#issuecomment-7122057931 （2026-11-24 12:28:51 台北時間，涵蓋 head `1a2ef4c4ded3241f9583f1e9d7a55e63080af29d`；GitHub 正式 reviews 為 0，依憲章 v5 §9 以留言為準）。
- 結論：通過。AC-T3-1、AC-T3-2、AC-T3-3、AC-T3-4、AC-T3-5、AC-T3-6、AC-T3-7、AC-T3-8 及完成條件 1、2 全部通過。
  - AC-T3-1～AC-T3-7 邊界與負面測試檢查：逐檔檢視 `supabase-config.test.ts`（4）、`functions-resolve.test.ts`（3，含 `/testing` 對應未排除）、`env.test.ts`（17）、`auth.test.ts`（12）、`router.test.ts`（24，以 `Object.keys(ROUTES)` 走訪全路由、字面比對 `adr010-env`、`throw` 只記 error name）、`api.test.ts`（`HealthResponseSchema` 2）、`lint-rules.test.ts`（修訂 3 表 14 列）、`deno.test-d.ts`（2 個 `@ts-expect-error`）。無弱斷言、無假綠燈、無 `eslint-disable`／`@ts-ignore`／`it.skip`／`it.only`。
  - AC-T3-8（`db` job `138216511857` 原始日誌核對）：確認 `Using project supabase/ at repo root (T-003+).`、`SERVE_READY after 3s`、`MOUNT_OK: packages/contracts appears in the container mount list.`、`No contracts resolution error in serve log.`、`GET /auth/v1/settings reports disable_signup = true`、`signup HTTP 422 error_code=signup_disabled`、`admin create user HTTP 200` 與 ES256 登入、`/health` 無 JWT → 401／`ANON_KEY` → 401／使用者 JWT → 200 `{"ok":true}`、4 行 `adr010-env has_supabase_url=true has_publishable=true has_secret=true only_legacy_keys=false`（`Key-name check passed (4 adr010-env line(s)).`）、`db-job-verify: all checks passed.`。
  - 突變測試 M1～M12（依 Hansheng 決定由 QA 核對報告與 artifact，未自行改程式）：對照 run `45323782247` execution artifact（`claude-execution-output-T-003-45323782247`，115 turns，`permission_denials: []`），M1～M12 皆實際改壞、跑指定單檔指令失敗、並還原後通過 `pnpm check`；報告 `#1`～`#13` 與 M1～M12 貼文片段皆與 artifact 逐字相符（M4 因執行環境截斷 4,745 字元而標明省略）。
  - 非阻擋備註（不構成缺陷）：① `docs/reports/T-003.md` M12 標題寫 `exit 1`，artifact Bash #28 實為 `Exit code 2`（`TS2578` 失敗本身屬實，以 artifact 為準）；② artifact Bash #9 曾執行一次 `tail -c 200 tooling/lint-rules.test.ts`（不在任務單特別規則 17 清單，但未被權限擋下，對產品與測試無影響）；③ 細微測試補充建議（可於後續單順手補）：`env.test.ts` 只測了 `SUPABASE_ANON_KEY` 單獨觸發 `only_legacy_keys=true`（未單獨測 `SUPABASE_SERVICE_ROLE_KEY`）、`router.test.ts` 未在 `OPTIONS`／錯誤回應額外斷言 `Access-Control-Allow-Headers` 與 `Vary`、`eslint.config.js` 的 `FN_ENTRY` glob（照任務單寫法）也會匹配假設存在的 `_shared/index.ts`。
- 缺陷：無。
- 待補驗 AC：本單無。ADR-009 (2) 遠端部署打包依憲章 v5 §0.1 維持「未驗證」，RLS 屬 T-004，前端 `bundle`／`e2e` 屬後續前端單。

## PR（待開）：T-017 Azure Speech adapter（發音評估＋TTS）與 loadAzureSpeechConfig（2026-11-28 02:30 台北時間）

- 分支：task/T-017（library PR，只驗單元層）。驗收的 Claude head：41e48565cd529959a33e35acbf512544c94fe6fc；QA commit 疊在其上，只加 QA 檔。
- CI run：開 PR 前只有 push run https://github.com/hansheng08/english-coach/actions/runs/46048932565（41e4856，mode full，`ci-ok (push)` success）。這個 run 略過了 db、e2e，列為未驗證，也不算 G3 綠燈。G3 以 PR 觸發的 pull_request run 為準，結果記在 PR 的 QA 驗收留言。
- 結論：通過。AC-T17-1～AC-T17-11 通過（依 CI 的 TC-1～TC-20 加上 QA 探針 QA-1～QA-11）。本單沒有畫面，預覽與憲章 §15.9 的 UI 檢查不適用。
- QA 探針：`supabase/functions/_shared/providers/azure-speech/azure-speech.qa.test.ts`（QA-1～QA-11）涵蓋這些情境：
  - region 的各種非法字元
  - `Pronunciation-Assessment` 的 UTF-8 base64 剛好五個鍵，標頭剛好四個
  - 毫秒的四捨五入，以及進位後 `endMs < startMs` 的修正
  - 只取 `NBest[0]`
  - 各種格式錯的 `Success` 回應
  - 狀態大小寫
  - SSML 屬性值跳脫
  - `durationMs` 進位
  - 錯誤表順序與 3xx／4xx／5xx 邊界
  - `Retry-After` 格式
  - 金鑰先遮蔽再截斷（不留殘段）
  - 不重試
  - 計時器有清掉
  - 讀錯誤內容時逾時
  - 中止後才 reject 仍是 timeout
  - `fetch` 同步丟例外
- 突變：`docs/qa/mutants/T-017.json` 40 筆，由 CI 的 `taskcheck` 執行，結果以 PR run 為準。
- 非阻擋備註（不構成缺陷，可列入 A-004 或之後的修正單）：
  - ① `fetch` 沒有設 `redirect`（預設 follow），真的遇到 3xx 時執行環境會自動跟隨，`Ocp-Apim-Subscription-Key` 標頭也會一起送到轉址目標；表上「3xx → unavailable」只有在執行環境把 3xx 交回來時才適用。Gemini adapter 目前也沒有設。
  - ② `loadAzureSpeechConfig` 不 trim 金鑰（與 `loadGeminiKey` 相同）：環境變數的金鑰前後若有空白，遮蔽比對的是含空白的字串，回應裡若只出現金鑰本體就不會被遮蔽。
  - ③ `NoMatch` 等沒聽到聲音的狀態若帶了不是陣列的 `NBest`，會回 `invalid_response` 而不是 `ok`。
  - ④ `classifyAzureError` 多了選用的第三個參數 `apiKey`（報告已說明，兩個參數時與任務單介面相同）。
- 缺陷：無。
- 待補驗 AC：本單無。真實回應格式由 A-004 驗證（任務單「不在本單」）。

## PR #117：T-016 Groq Whisper adapter（STT＋逐字時間戳記）與 loadGroqKey（2026-11-28 10:02 台北時間）

- PR：https://github.com/hansheng08/english-coach/pull/117（task/T-016，library PR，只驗單元層）
- head SHA：a7f3ef50dfd5878ba29fbf5543e3e296a2f94c15（Claude 887556c9dddad16c5ee92594b4b5c982f48847a3＋QA commit a7f3ef50dfd5878ba29fbf5543e3e296a2f94c15，只加 QA 檔）
- CI run：https://github.com/hansheng08/english-coach/actions/runs/46096175356（`pull_request`，mode full，`ci-ok` success；完成於 2026-11-28 10:09:21 台北時間）。略過、未驗證的 job：無。
- 結論：通過。AC-T16-1～AC-T16-11 通過（依 CI 的 TC-1～TC-22 加上 QA 探針 QA-1～QA-10）。本單沒有畫面，預覽與憲章 §15.9 的 UI 檢查不適用。
- QA 探針：`supabase/functions/_shared/providers/groq/groq.qa.test.ts`（QA-1～QA-10）。
- 突變：`docs/qa/mutants/T-016.json` 32 筆，由 CI 的 `taskcheck` 執行，結果以 PR run 為準。
- 非阻擋備註（不構成缺陷）：① `classifyGroqError` 多了選用的第二個參數 `apiKey`。② `AzureSpeechConfig` 型別宣告等號後面少一個空白。③ 真實回應格式由 A-002 驗證。
- 缺陷：無。
- 待補驗 AC：本單無。真實回應格式由 A-002 驗證（任務單「不在本單」）。

## PR #259：T-036 履歷上傳與面試題（含 T-036-fix1、T-036-fix2、T-036-fix3）（2026-12-06 16:34 台北時間；G3 合併 2026-12-07 10:55）

- PR：https://github.com/hansheng08/english-coach/pull/259（`task/T-036`，有畫面的前端＋後端＋資料庫 PR）
- head SHA：`1803b61c0e63f498ac8bc4bfe8a8cc9988466764`（Claude T-036-fix3 `3278f7cd4d51b259449e0252bea0474e12408c28`＋合併 `main` 的 `40a907b3c983180e99f029c821179bc51d9ce84d`；QA 檔以 `[QA]` commit `a1afa1d40ef8619445d7cb8aabf387b7b98d7cfe` 加上，只含 QA 擁有檔）。合併進 main 的 merge commit 為 `89a4c230a1a10a420d910d62e110c26e99ae449c`。
- CI run：https://github.com/hansheng08/english-coach/actions/runs/47624666085（`pull_request`，同 head，mode full，2026-12-06 15:48:30–16:25:40 台北時間，`## ci-ok: PASS`，`Skipped (not verified): none`）。Vitest 329 個檔、3203 個測試全過；db-test `OK 16 file(s), 505 test(s)`；e2e 160／160；taskcheck：`scope-check: OK`、`ac-coverage: OK`、`report-lint: OK`（T-036、T-036-fix1、T-036-fix2、T-036-fix3），突變 92／92 KILLED。驗收留言：https://github.com/hansheng08/english-coach/pull/259#issuecomment-7454459359
- 結論：通過。AC-T36-1～AC-T36-10、AC-T36-12～AC-T36-23 通過。AC-T36-11 無法驗證：憲章 §15.9 的 UI 檢查尚未接進 CI（O-022）；E2E TC-13 只覆蓋「有履歷」與刪除確認兩個狀態（360、412、768、1280、1440 五個寬度），需 Hansheng 開預覽網址在手機與電腦上看。
- 先前退件：
  - D-1（刪原檔失敗後重試永遠 404、原檔留在雲端）已由 T-036-fix2 修正：依 ARCHITECTURE v1.29 §4.9 第 4 點改成退休 → 刪原檔 → 刪列，物件已不存在視為成功。
  - D-2（E2E TC-9 的測試 PDF 沒有個資）已由 T-036-fix3 關閉：測資改含虛構電話與 Email，並新增全 0 案例；產品程式未改。
- QA 探針：`packages/contracts/src/resume.qa.test.ts`、`supabase/functions/_shared/ai/resume-questions.qa.test.ts`、`supabase/functions/_shared/db/resume-store.qa.test.ts`、`supabase/functions/api/resume.qa.test.ts`、`supabase/functions/api/resume-delete-retry.qa.test.ts`、`apps/web/src/api/supabase/resume.qa.test.ts`、`apps/web/src/features/resume/ResumePage.qa.test.ts`、`apps/web/src/features/resume/ResumePage-delete-retry.qa.test.ts`（QA-T36-1～19、QA-T36-R1a、R1b、R2）。
- 突變：`docs/qa/mutants/T-036.json` 92 筆（M1～M83 沿用，M52 因 fix2 改寫重新定位、不放寬；M84～M92 針對 fix2 的刪除順序與「物件已不存在」判斷），PR run 的 taskcheck 92／92 KILLED。SQL 的突變不在清單（Vitest 執行器跑不到），由 pgTAP 負責。
- 非阻擋備註（不構成缺陷）：
  - 部分文案不在 `resume.md`（載入中、讀不到履歷、錯誤卡標題、「舊的履歷與題目沒有變。」、「重新上傳」等），任務單允許文案待 Designer，已集中在 `apps/web/src/features/resume/text.ts`。
  - `generateResumeQuestions` 多一個 `model` 參數：使用者選的模型確實送到 LLM（QA-T36-8、11）。
  - `ApiClient` 多 `removeResumeFile`：用組成根注入的 bucket，`fakes.ts` 有預設值。
  - `file_name`、`pii_removed` 有預設值，資料庫接受空檔名與負數／小數計數（只有 API 擋）：影響僅限本人繞過 API 改自己的列；建議 Architect 後續加 `char_length(file_name) > 0` 與非負整數檢查。
  - `createResumeStore` 把 Storage 錯誤的 `statusCode` 交出來的轉接沒有單元測試（只靠讀程式）；Storage 刪不存在物件時回不回錯仍未驗證（ARCH v1.29 亦標未驗證），兩種都當成功。訊息含 `not found` 一律視為成功，是任務單 AC-T36-19 指定的規則。
  - 換新履歷時刪舊檔失敗、或 `POST /resume` 失敗後刪剛上傳的檔失敗，會留下孤兒檔；任務單明文接受（只記 log）。
- 缺陷：無（D-1、D-2 已修正）。
- 待補驗 AC：AC-T36-11（預覽網址與憲章 §15.9 UI 檢查，屬 O-022）。

## T-027a：建卡、lookup、enrich 後端與 `ApiClient`（含 T-027a-fix1；`task/T-027a`；2026-12-07 台北時間）

- PR：https://github.com/hansheng08/english-coach/pull/264（`task/T-027a`，library PR，沒有畫面，只驗單元層與 AC 語意）
- head SHA：`f5ba25de0eaef38343d86b83d09f6378b176217b`（合併 `main` 的 `a8df32245c63daf552f44b2627cc3c36eefe6bd9`；父提交為 `[QA] T-027a mutants` `587b724c1d3992975fcfa8d88230ad6685f3479d`）。合併乾淨：combined diff 為空；`diff(587b724, f5ba25d)` 與 main 一側（`docs/TASKS.md`、`docs/tasks/T-027a-fix1.md`）相同，沒有產品檔重疊。`mergeStateStatus` 為 CLEAN。
- CI run：https://github.com/hansheng08/english-coach/actions/runs/47756505114（`pull_request`，同 head，attempt 1，2026-12-07 13:28:12–13:44:13 台北時間，`## ci-ok: PASS`，`Skipped (not verified): none`）。Vitest 335 個檔、3271 個測試全過；db-test `OK 17 file(s), 523 test(s)`（db job `Result: PASS`）；e2e 160 通過、0 失敗；突變 15／15 KILLED（M1～M15）；`scope-check`、`ac-coverage`、`report-lint`（`T-027a.md`、`T-027a-fix1.md`）均 OK。同一 head 的 push run https://github.com/hansheng08/english-coach/actions/runs/47756499071 success（`ci-ok (push)`，依設計略過 db／e2e／taskcheck）。`g3-comment-guard`（commits/f5ba25d/status）success，「0 comment(s), no violation」。
- 驗收範圍：依憲章 2026-12-06 修訂第 1 點，fix1 只看 `861ad8d..7a44d76`；update-branch 只核對合併是否乾淨與 main 帶入的檔。沒有重跑突變、全量 vitest、db、e2e。
- 結論：通過。AC-T27-1～AC-T27-9、AC-T27-15～AC-T27-18 通過；D-1 已關閉。AC-T27-3 為單元層通過（見前置 5）。
- AC：
  - AC-T27-1 通過：D-1 已由 fix1 修正。
  - AC-T27-2 通過；E1「含 chunk」與 S1 比對改由 AC-T27-18 規定。
  - AC-T27-3 通過（單元層）；PostgREST 實際回傳形狀見前置 5。
  - AC-T27-4～AC-T27-9、AC-T27-15、AC-T27-16 通過。
  - AC-T27-17 通過：TC-14～16 與 trim／省略案例。
  - AC-T27-18 通過：檔案不含 `chunkKey`／`detectChunkHits`；大小寫與連續空白折疊、連字號不折疊。
- 範圍：產品與測試變更都在任務單「要做」清單內；main 併入的只有任務單與 TASKS.md。
- 缺陷：無（D-1 已關閉）。
- 非阻擋備註：
  - TC-16 不能單獨證明 handler 有呼叫 `checkMeaningZh`（請求 schema 先擋 `'OK'`）；trim 案例有鎖住寫入。不另開修正單。
  - E1 的「含 chunk」改為內部子字串＋詞界，不再用 `detectChunkHits`，這是 AC-T27-18 的規定。
  - 規則名 `adr027-01` 沒有對應 ADR-027。
- 前置 5（§4.22.6 PostgREST 四項）：EVENTS.log 有 2026-12-07 11:05 派 SRE，以及標為 11:13、註明「補記於 13:14」的完成紀錄（本機 supabase start，main `89a4c23`，CLI 3.2.0，未連雲端）。已記下：回傳長度 1 的陣列、`r_card` 為巢狀物件且含 `chunk_key`、`p_priority_new` 為 null 時 HTTP 400 與 code `22004`。未記錄 ARCH 寫死的 message（`create_card: p_priority_new must not be null`）。另記了 `r_already_collected` 新建 false、重複 true（同 id），不在四項之內。因此不以該紀錄把 AC-T27-3 改為完整通過。QA 未自行實測。
- 突變：`docs/qa/mutants/T-027a.json` 15 筆，PR run 15／15 KILLED。

## T-025b：備料補齊——種子補位、批次 enrich、中午素材、跟讀 TTS 預先產生（含 T-025b-fix1、T-025b-fix2；`task/T-025b`；2026-12-07～2026-12-08 台北時間）

- PR：https://github.com/hansheng08/english-coach/pull/268（`task/T-025b`，library PR，沒有畫面，只驗單元層與 AC 語意）。2026-12-08 09:22 台北時間合併，merge commit `569609f50e4b7dafa917f8300880203709b4b9e1`（父提交為 main 的 `2454c361e79e801905d5aec344b381cd928d4407` 與 PR head）。
- 最終驗收 head：`0e291ec59a267361bbc2ab5fb5aa390dd8a48815`（`Merge branch 'main' into task/T-025b`，父提交為 `[QA] T-025b mutants: remove equivalent M38` `ec1e19e5e7ceb0bc1ed47aa4f95e4c25ad6e36d0` 與 main `2454c361e79e801905d5aec344b381cd928d4407`）。相對 fix2 `2765155` 與 `ec1e19e` 的差異只有 `docs/TASKS.md`、`docs/tasks/T-025b.md`、`docs/tasks/T-025b-fix1.md`、`docs/tasks/T-025b-fix2.md`（純 docs 的 main 合併）。`mergeStateStatus` 為 CLEAN。
- CI run：https://github.com/hansheng08/english-coach/actions/runs/47841012806（`pull_request`，同 head，attempt 1，2026-12-07 22:21:59–22:44:27 台北時間，`## ci-ok: PASS`，`Skipped (not verified): none`；ci-guard、e2e、db、bundle、check、taskcheck、ci-ok 全部實際執行且成功）。Vitest 336 個檔、3335 個測試全過；db-test `OK 18 file(s), 556 test(s)`（含 `t025b_top_up_seed_cards_test.sql`，db job `Result: PASS`）；e2e 160 通過；突變 48／48 KILLED；`scope-check`、`ac-coverage`、`report-lint`（`T-025b.md`、`T-025b-fix1.md`、`T-025b-fix2.md`）均 OK。同一 head 的 push run https://github.com/hansheng08/english-coach/actions/runs/47840997286 success（`ci-ok (push)`，依設計略過 db／e2e／taskcheck）。`g3-comment-guard` success。前一個 head `ec1e19e` 的 PR run https://github.com/hansheng08/english-coach/actions/runs/47837422917 也是 success。合併後 main 上 `569609f` 的 push run https://github.com/hansheng08/english-coach/actions/runs/47961991670 success。
- G3 驗收留言：https://github.com/hansheng08/english-coach/pull/268#issuecomment-7485744704 （第一行為「QA 通過：AC-T25-20～AC-T25-29、AC-T25-33～AC-T25-43」，已與預先備好的最終版逐位元組比對相同）。
- 驗收範圍：依憲章 2026-12-06 修訂第 1 點，CI 已涵蓋的（vitest、e2e、pgTAP、突變、taskcheck）取 PR CI，不重跑。QA 做 AC 語意、CI 測不到的行為與範圍，並以單點修改探測測試是否真的鎖住 AC。第一輪驗收讀了 `eae290d`（含 `[QA] ae13f3c`）與 fix1 `028ac23` 的全部產品與測試檔；fix2 審查 `1b6bbc6..2765155`；最後一個 head 只複驗增量（純 docs）。
- 範圍檢查：34 個檔案（第一輪）全在任務單允許清單內；fix1 只動 2 個檔案；fix2 只動 4 個測試檔與 `docs/reports/T-025b-fix2.md`（+171／−1，−1 是 import 行），沒有產品程式、`*.qa.test.ts`、突變檔的變更。PR 的 taskcheck 列 37 個變更檔，多出的是 fix2 與 `[QA]` 突變檔。
- 結論：通過。AC-T25-20～AC-T25-29、AC-T25-33～AC-T25-43 通過，修正輪新增的 AC-T25-44（fix1）與 AC-T25-45（fix2）通過；D-1 已關閉。
- 驗收歷程：
  - 第一輪（head `028ac23`）：產品行為與 ARCH 一致，但單點修改探測顯示 20 處修改後測試仍全過，退件（D-1，測試鎖定不足，中）。同時寫入 `docs/qa/mutants/T-025b.json`（49 筆，`1b6bbc6`）。
  - fix2（`2765155`）：只補測試（TC-68～73）。Claude run 的 run-mutants 有 19 筆 `MU-UNEXPECTED`（被 fix2 新測試殺死、不含原 expectFail）與 M38 存活。QA 逐筆找出殺死它們的測試並更新 expectFail（`8678dce`）。
  - M38：見下方「突變 M38」。
- AC：
  - AC-T25-20 通過（單元層）：補位 limit、順序、rpc 參數有測試鎖住；PostgREST 實際回傳形狀未實測。
  - AC-T25-21 通過：`enrichBatch` 有直接測試（逾時、輸出上限、重複與未送出的 `i`、去標記）與只補空欄位（fix2 TC-71、TC-72）。
  - AC-T25-22 通過：單次請求、`i` 序號、8192／30000、補位卡不送、任何 err 不讓計畫失敗。
  - AC-T25-23 通過：重複與未送出 `i`；§4.14.2 各欄邊界（`plain_en` 5～25 詞、換行、虛詞、`context_zh` 1～60 字與漢字、恰 3 個干擾項）由 fix2 TC-68～70 鎖住。
  - AC-T25-24 通過：`shuffleBlocks` 固定輸出（與獨立參考實作一致）；blocks 3～6 個與語塊只佔 1 塊由 fix2 TC-70 鎖住。
  - AC-T25-25 通過：順延、補位、`noon_items`／`card_ids` 對應、state／due_date 不變。
  - AC-T25-26 通過（單元層）：快取、合成、上傳、`recordCall`、失敗不重試有鎖；真實 TTS 服務未驗證。
  - AC-T25-27 通過（單元層）：`seed_remaining` 取自 `countUnusedSeeds`，錯誤形狀 → null；PostgREST 實際回傳形狀未實測。
  - AC-T25-28 通過：`prng.ts` 未改動，測試固定前 5 個輸出。
  - AC-T25-29 通過：新 `PlanStore` 函式皆帶 `user_id`；`PlanDeps` 新欄位必填、預設值與 `AppError` 型別。
  - AC-T25-33 通過：`category_skipped` 只記實際 `news_unavailable` 的類別。
  - AC-T25-34 通過：`claimed_at.lt."…"` 雙引號有鎖。
  - AC-T25-35～AC-T25-41 通過：重試路徑單一快照與一次用量查詢；失敗路徑不呼叫 LLM 且計畫仍 `ready`；已凍結名單的重試不搶租約；六種原因與優先順序（兩個入口一致）；`llm_batch_failed` 只在有卡被送進且請求失敗時寫入；`/noon/today` 與 `/plan/today` 回凍結的 `noonFallbackReason`；`PlanLlm` 型別與 `toPlanLlmFailure` 接線。
  - AC-T25-42 通過：migration 與 pgTAP 檔符合 ARCH 清單，PR run 的 db job 通過。
  - AC-T25-43 通過：缺口公式與 `PlanDbClient.rpc` 轉接。
  - AC-T25-44（fix1）、AC-T25-45（fix2）通過。
- 缺陷：無（D-1 已關閉）。
- 突變 M38：`docs/qa/mutants/T-025b.json` 原有 49 筆，其中 M38（`packages/domain/src/noon.ts` 的 `contextOf`，`length >= 1` 改成 `length >= 0`）是等價突變：`contextOf` 先 `trim`，再對同一個 `trim` 後的字串要求 `length >= 1 && length <= 60 && HAN.test(t)`；長度 0 代表空字串，而 `HAN.test('')` 為 false，所以 `>= 1` 與 `>= 0` 對任何輸入結果相同，任何測試都殺不死。`tooling/run-mutants.mjs` 的 schema 只允許 `id`、`file`、`before`、`after`、`expectFail`，沒有等價或略過標記。刪除 M38 經 Hansheng 於 2026-12-07 核准，以獨立 `[QA]` 提交 `ec1e19e` 執行；刪除後共 48 筆，本機實跑與 PR run 都是 48／48 KILLED。
- 非阻擋備註：
  - TC-73（低）：`PREGENERATE_TTS_TIMEOUT_MS` 的測試只斷言常數值，不驗證實際傳入 `synthesize` 的逾時（假 TTS 不看逾時）；呼叫處若改成別的字面值，測試不會抓到。
  - 干擾選項與同義詞比對只做 `toLowerCase`、`trim`、壓空白，與 T-027a 一致，連字號與標點不折疊。
  - `enrichBatch` 部分寫回失敗時整批不採用（保守作法，不讓計畫失敗）。
  - `seed_chunk_id` 為全域唯一，多使用者時第二位無法轉同一顆種子；目前單一使用者不影響。
  - `PREGENERATE_TTS_TIMEOUT_MS` 與 T-021 的 TTS 逾時常數重複定義。
  - T-061a 的「reason 為 null」測試，因重試需要可用的 LLM，預期值被合理調整（報告已列）。
- 未驗證：
  - PostgREST（supabase-js）對 `top_up_seed_cards`（陣列）與 `count_unused_seeds`（數字）的實際回傳形狀；SRE 只記錄過 `create_card`。AC-T25-20、AC-T25-27 因此只算單元層通過。
  - 真實 TTS 服務與 Edge Function 執行環境的接線（本機沒有 Deno）；AC-T25-26 只算單元層通過。
- 突變：`docs/qa/mutants/T-025b.json` 48 筆，PR run 48／48 KILLED。

## T-030 驗收（QA，Hansheng 團隊）— 2026-12-08（台北時間）

### 驗收對象
- 分支 `task/T-030`。第一輪驗收 head `682ca31337493e91970e629d9c1a684b751e6ec3`（Claude run 47997645046，`repository_dispatch`，分支 head 取自 run log；run 前的 head 為 `37a2290`）；之後 `[QA] 1d0b81b` 加入突變檔，Claude run 48580537950（T-030-fix1，head `6d76f6c`）只補測試，QA 再提交 `d0a4104`（只改突變檔 expectFail）；update-branch 把 main `5a63744` 併入得 `1b660f3`（帶進的只有 `CLAUDE.md` 與 `docs/**` 文件）。最終驗收 head：`1b660f348f34f4f99a05bdecb9c4ca71175d57a1`。`origin/main`（`5a63744`）為此 head 的祖先（update-branch 已併入 main）。
- 合併：PR https://github.com/hansheng08/english-coach/pull/279（`task/T-030`，library PR，畫面是 T-031）由 hansheng08 於 2026-12-11 03:03 台北時間合併，merge commit `38ef978197205c612b38003d70e6ed798c984de8`；G3 驗收留言 https://github.com/hansheng08/english-coach/pull/279#issuecomment-7595569822 與 PR 本文已逐位元比對，和定稿一致；main 的 push run https://github.com/hansheng08/english-coach/actions/runs/48623588706（head `38ef978`）success（push 觸發，依設計略過 db、e2e，不算完整驗證；db、e2e、突變在合併前的 PR run 48602191391 已實際執行）。
- 範圍：變更 18 個檔案，全在任務單 v1.5「要做」清單內；沒有動範圍外檔案、`docs/qa/**`、`*.qa.test.ts`；`router.test.ts` 列為修改但未動（報告說明：避免改動 `t032-regression-static` 釘住的 `it` 數量）。
- QA 的 T-030 測試案例（`docs/qa/T-030-test-cases.md` v5）已在 main；沒有 Q-xxx 任務單。QA 派工前探針（本機提交 `6642800`，QA-1～QA-11）從未 push，不在此 head 上；其中 QA-3（釘住舊的少報大小行為）與 QA-6（`UNDECIDED` 命名）需先更新才能併入分支（須經 Hansheng 核准）。

### 方法
依憲章 2026-12-06 修訂：vitest、突變、taskcheck、e2e、pgTAP 以 PR CI 為準，不重跑、不手動跑突變。QA 做 AC 語意審查（讀測試是否真的斷言 AC 的預期行為）、與規格逐條對照，並用 QA 自己的探針（不提交）測 CI 測不到的邊界：奇數 chunk 省略 padding 後接完整 chunk、`0xFFFFFFFF` 後接 `LIST` 的各種長度、chunk id 的 `0x7f`／`0x1f`／前導空白／高位元、fmt 長度 17／18、extensible／8-bit、尾巴 1／7 位元組、重複 `data`、參數邊界；handler 層的空文字加 `timing: 'none'`、Azure `NoMatch`（空文字、分數 0）、0 位元組快取連續兩次、快取 1 位元組；T-029 瀏覽器 WAV 對 parser 的相容（1 秒、30 秒、0.2 秒）。

### 逐條結果
- 通過：AC-T30-1～AC-T30-16。
- AC-T30-3 的「覆寫」子句豁免（延後至後續單（編號由 TechLead 定）；Hansheng 已同意，ARCH v1.31 對齊）；其餘（快取命中取長度、未命中與 0 位元組重新合成、`find` 失敗回 502 `storage_failed`（`download`）、合成失敗不評分、`POST /tts` 的 0 位元組不回 500）通過。

### 缺陷
- **D-1（中低，已豁免）損壞（0 位元組）TTS 快取物件不會被覆寫。** 重現：`find` 回 0 位元組 → `ensureTtsAudio` 合成成功 → `TtsStore.upload`（`upsert: false`，已存在視為成功）→ 物件仍是 0 位元組；再送一次請求，再合成一次（QA 探針確認 `synthesize` 兩次）。預期（任務單 AC-T30-3、ARCH v1.16 §4.18.1 順序 3）：重新合成並覆寫。實際：`POST /shadow/attempts` 回應正確；`POST /tts` 回 200、`cached: false`，簽名網址仍指向 0 位元組物件。
  - 根因是規格互相矛盾：覆寫需要改範圍外的 `tts-store.ts`，而 `tts` bucket 只有 select／insert policy（`20261129000201_t021_tts_bucket.sql`；ARCH §4.12.1 不允許 `update`、`delete`）。
  - 處理：Hansheng 已同意（幕僚長轉達）將該子句延後至後續單（編號由 TechLead 定）。ARCH v1.31（ARC-29）改為「損壞快取視為未命中、重新合成一次、不覆寫、不刪除」，後續單用修復副本新路徑（`<h>.r1.mp3`，只用 `insert`）；已知限制：後續單完成前 `/tts` 的簽名網址仍可能指向空檔。QA 測試案例 `docs/qa/T-030-test-cases.md` 的 X-3.2 文字已在本文件 PR 一併對齊（見 `docs/qa/T-030-test-cases.md`）。
- **D-2（中，已關閉）QA 突變檔 93 個中 14 個未殺死**（M5、M11、M12、M24～M28、M35、M37、M38、M61、M64、M78）：產品行為正確，測試缺口（含正規化輸出的樣本內容從未被驗證，M35）。T-030-fix1 只補測試（AC-T30-16、TC-32～TC-41），QA 將這 14 筆的 expectFail 改指向新標籤後本機實跑 `run-mutants`：93／93 殺死、沒有 MU-UNEXPECTED。
- 無其他缺陷。

### 未驗證
- 真實 Azure 發音評估與 Groq STT、Supabase Storage／RLS 與 PostgREST 的實際行為（本機沒有 Docker）；AC-06 的 ≤ 5 秒回應時間（端點只有 8 秒逾時與假依賴測試）。
- 畫面（T-031）。
- PR run 的 db、e2e、突變在最終 head 的結果：PR run 48602191391（pull_request，head `1b660f348f34f4f99a05bdecb9c4ca71175d57a1`，01:18:12–01:52:50 台北時間）success，`ci-ok: PASS`，`Skipped (not verified): none`；突變 93／93 殺死；`g3-comment-guard` success。

### 觀察（低）
- TC-24（任務單文字待更正）：任務單寫「奇數 chunk 後面還有 1 位元組 → 400」，那 1 位元組就是合法 padding，與 RIFF 規格及 ARCH padding 規則無法同時成立。實作與 `audio.test.ts` 取 RIFF 規格（1 位元組通過、2 位元組 400）。QA 探針確認「省略 padding 但後面接完整 chunk」「padding 之後還有 7 位元組」都是 400。任務單 TC-24 文字應更正（TechLead）。
- 「不評分」模式文字為空且 `timing: 'none'` 回 502（ARCH 順序 5 前後兩句字面有出入）；Groq adapter 在 `wordTimestamps: true` 時沉默回 `timing: 'words'`、空 `words`，走 200 路徑，實務上遇不到。
- `data` 之後再出現第二個 `data` chunk 回 400（ARCH 沒寫此情形）。
- 任務單 TC-26 的「掃原始碼」沒有寫成測試（QA 以 grep 確認 `SHADOW_AUDIO_*` 只在 `audio.ts` 定義）；既有截斷測試名稱仍寫 `clamped`，預期已改 400。
- 突變：`docs/qa/mutants/T-030.json` 共 93 個；其中 4 個（M32、M81、M84、M85）由舊任務的測試標籤殺死（`(AC-T29-3)`、`(AC-T21-15)`、`(AC-T21-6)`、`(AC-T20-6)`），T-030 自己的測試未獨立鎖住。

### 結論
QA 通過：AC-T30-1～AC-T30-16（AC-T30-3 覆寫子句豁免，延後至後續單）；PR run 48602191391（pull_request，head `1b660f348f34f4f99a05bdecb9c4ca71175d57a1`，01:18:12–01:52:50 台北時間）success，`ci-ok: PASS`，`Skipped (not verified): none`；突變 93／93 殺死；`g3-comment-guard` success。
