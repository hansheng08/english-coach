# ADR-022：重複收藏用資料庫生成欄位 `card.chunk_key` ＋ `unique (user_id, chunk_key)`（方案 B 的實作調整）
- 狀態：**草稿，待 G2**（Architect，2026-12-06；G2 PR，Hansheng Merge 即核准）｜日期：2026-12-06｜提出：Architect
- 相關：ARCHITECTURE v1.27 §4.22、§4.4、§4.13、§4.17、§5.1、§5.8.4；ADR-017 決定 4～6；ADR-019；任務單 T-063（暫定編號）、T-027a、T-025b、T-040、T-034、T-031
- 來源：PM 決定「同一使用者收藏同一語塊不建第二張卡，畫面顯示『已收藏』」；TechLead 寫 T-027a 時指出 v1.26 沒有回應形狀、比對規則與資料庫約束；Hansheng 2026-12-06 01:20 決定採方案 B 並走 G2（幕僚長 ARC-25）；SRE 只讀查證（以 origin/main `0ccc87a` 為準）建議改用資料庫生成欄位；PM 依 PRD v1.6 AC-07／AC-16／AC-19 對 `/evening/upgrade` 遇到已收藏卡做了判斷（幕僚長轉達）。

## 背景
- `public.card` 現在沒有 `(user_id, chunk)` 的唯一條件（只有 `card_seed_chunk_id_key`、`card_id_user_id_key`）。同一個語塊送兩次就會有兩張卡，複習會重複出現同一句。
- 「同一個語塊」不能只比原字串：`Take ownership`、`take  ownership`、`Buy-in`／`buy in` 對使用者是同一個。種子庫早已有同樣的定義：`packages/seed-data/src/seed-chunks.ts` 的 `chunkKey`（連字號換空白 → `normalizeWords` → 單一空白接回），600 筆種子用它互不重複。
- 使用者會連點兩次「＋」、兩台裝置同時收藏，或 `/evening/upgrade`、`daily-prep` 種子轉卡與手動收藏同時發生。只在應用程式裡「先查再寫」擋不住（兩個請求都查到「沒有」，再各自寫入）。

## 選項
| | A：先查再比（不加約束） | B1：`chunk_key` 一般欄位，由 TS 算好寫入（我先前的草稿） | **B2：`chunk_key` 資料庫生成欄位（`GENERATED ALWAYS AS (public.card_chunk_key(chunk)) STORED`）＋ unique** |
|---|---|---|---|
| 做法 | `POST /cards` 先 `select` 再 TS 比對，有就回 409 | TS 算 key 並寫入；unique 約束；`on conflict do nothing` 後讀回 | 資料庫由 `chunk` 自動算出 key；unique 約束；寫入與讀回在一個 SQL 函式 `public.create_card` 內 |
| 併發 | **仍可能重複**（check-then-act 競態） | 資料庫擋下第二個 | 同 B1。我在本機 PostgreSQL 17.5 對同一語塊同時呼叫 8 次：1 次新增、7 次回既有卡、只有 1 列（一次性實驗，**不是 CI 測試**） |
| client／server 能否偽造 key | 沒有 key | 能（直接 `insert` 可帶任意值；只能靠慣例不信任） | **不能**：生成欄位不接受寫入值（實測：帶 `chunk_key` 的 `insert` 回 `428C9`，錯誤訊息為不能對生成欄位寫非預設值） |
| 既有 `insert into public.card`（`t004`、`t006`、`t032` 的 pgTAP fixture 共 3 檔） | 不影響 | `not null` 且無預設值 ⇒ **每個 insert 都要補欄位，否則 CI 全紅**；`tooling/t050-data.qa.test.ts`（QA 擁有）逐行鎖定 `t004_rls_test.sql`，連帶要 QA 另開單 | **不影響**（insert 不帶 `chunk_key`；生成欄位自動補） |
| 算法份數 | 只在伺服器 | TS 一份，但漏算的寫入者在 DB 才失敗 | PG 一份（權威）；TS 只有**測試與 mock 用的對照實作**，靠同一批向量保證等價（§4.22.4） |
| 回應 | 409，前端拿不到既有卡 | 200 `{card, alreadyCollected}` | 同 B1 |
| 風險 | 機制上不可能歸零重複 | 同一規則要在 TS、PG（若 backfill）兩處維護 | JS 與 PG 對**非 ASCII** 的判斷不一致（§4.22.3 把字元集合寫死；已知差異列在 §4.22.3）；生成欄位與函式有 `EXECUTE` 權限需求（實測：沒有 `EXECUTE` 的角色連 `insert` 都會 `permission denied`） |

## 決定
採 **B2**（仍是 Hansheng 決定的方案 B：新增欄位、`unique (user_id, chunk_key)`、重複時回既有卡與 `alreadyCollected=true`）。與我最初的「TS 計算」設計（B1）相比，改了這些：
1. **`chunk_key` 由資料庫生成**，不是 TS 算好再寫。client 與 server 都不送 `chunk_key`，無法偽造；`CreateCardRequestSchema` 本來就是 `strictObject`，多送 `chunkKey` 直接 400。
2. **算法權威在 PG 函式 `public.card_chunk_key(text)`（IMMUTABLE）**；TS 只留對照實作（`packages/domain/src/chunk-key.ts`，供單元測試、前端 mock、測試用假資料層），不用於正式寫入路徑。
3. **等價靠「同一批向量」**：一份 JSON 向量檔；vitest 跑 TS 對照實作，pgTAP 跑 PG 函式；drift 測試（`packages/seed-data/src/chunk-key-drift.test.ts`；不放 `tooling/`，因為那裡沒有 Node 型別、且 ESLint 禁止相對路徑跨進 `packages/*`）比對 JSON 與 pgTAP 內嵌的 `$json$…$json$::jsonb` 逐位元組相同；vitest 用 `import … from './chunk-key-vectors.json'` 載入（`packages/domain/tsconfig.json` 的 `include` 加 `src/**/*.json`，已在暫存工作樹實測 `tsc -b`、ESLint、dependency-cruiser、vitest 通過）；QA 不看實作、依規格獨立重算期望值。
4. **字元集合寫死**（空白、字頭尾符號各是哪些字元），不依賴 collation 或 `\s`／`lower()` 的環境判斷。
5. **讀回改走 SQL 函式 `public.create_card`**（`plpgsql`、`security invoker`、`returns table (r_card public.card, r_already_collected boolean)`；insert … on conflict do nothing，必要時條件更新 `priority_new`，再讀回；`p_synonyms` null 轉 `'{}'`、`p_priority_new` null 則 `raise`，完整宣告見 ARCHITECTURE §4.22.6），因為生成欄位的值只有資料庫知道，TS 不能（也不該）自己算 key 來讀回；upgrade 的條件更新也必須在同一交易內完成。
6. **不再需要**「`chunk_key` 建立後不可改」的 trigger（生成欄位本來就不能被直接更新）、「server 端計算 key」的程式規定、既有 pgTAP 的欄位補寫。
7. **正規化規則採種子庫 R6／`chunkKey` 與 `normalizeWords` 的行為**，不用 §4.7 的命中判斷規則（§4.7 另外把彎引號換成直引號；K1 不允許彎引號，所以對合格輸入沒有差別）。
8. **不做**：詞形變化與同義詞的合併（`take ownership` ≠ `took ownership`、`sb` ≠ `someone`）。理由：合併要詞形還原與語意判斷，錯合併會讓使用者**收不進**想收的卡，比重複更糟；§4.7 的詞形規則用途是判斷「講出來了沒有」。若 PM 要合併，另開決定。
9. **重複時預設不更新任何欄位**（`POST /cards` 與種子轉卡），回原卡；不合併新送來的 `meaningZh`／`exampleEn`／`synonyms`／`sourceSentence`，也不改 `priority_new`。理由：原卡可能已進複習，欄位突然變動會讓使用者困惑；空欄位本來就由 enrich／`daily-prep` 補（§4.17）。`POST /cards` 不帶 `priority_new`，對應的是隨時手動收藏（AC-10），不是 AC-16，因此不適用下面第 10 點。
10. **`POST /evening/upgrade` 的例外**（PM 依 PRD v1.6 AC-07／AC-16／AC-19）：`create_card` 加必填參數 `p_priority_new`（upgrade 傳 true，`POST /cards` 傳 false）。新建時寫入該值。重複時：原卡仍是新卡（`state = 'collected'` 且 `due_date` 為 null）→ 只把 `priority_new` 設為 true，其他欄位不動，滿足 AC-16／AC-07；原卡是 Learning／Reviewing／Mastered → 不更新任何欄位、不拉回新卡、不重置進度（AC-19 狀態不倒退；PM 將於下次 G1 補進 AC-16）。兩種重複的 `alreadyCollected` 都是 true。`priority_new` 只會從 false 變 true，不會被此函式覆寫成 false。
11. **`POST /cards` 的 `sourceSentence`：`sourceType = 'news'` 時必填且非空，其餘選填**（v1.27 第三輪；PM 依 PRD v1.6 裁定）。主檢查在 contracts 的 `CreateCardRequestSchema`（`z.strictObject`＋`superRefine`，違反回既有 400 `validation`，`issues.path` 為 `'sourceSentence'`，不新增錯誤碼）。非空定義是「不是 null、也不是 `''`」，schema 與 `create_card` 都不 trim。`create_card` 另有前置檢查（v1.27 第四輪）：`p_source_type = 'news'` 且原句為 null 或 `''` 時，在 `insert` 之前 `raise`（`errcode 22023`，訊息寫死；重複路徑同樣先檢查）。handler 對此回 500 `db_failed`，不映射成 400。沒有在 `public.card` 加對應 CHECK：main 上 t004、t006 的 pgTAP fixture 已有 `news` 且未帶 `source_sentence` 的 insert，加了會讓既有測試失敗（詳見 ARCHITECTURE §4.22.5）。直接 `insert` 不受函式檢查保護；`authenticated` 依現行 grant／`card_insert_own` 可以這樣寫入，是否收回 INSERT 權限標不確定。
12. **任務單切分**：chunk_key 一組（migration、函式、domain 對照實作、向量、pgTAP、drift 測試）獨立成前置子單（暫定 T-063，正式編號由 TechLead 給），T-027a、T-025b、T-040 依賴它。理由：同時動 DB、函式、domain 與兩套測試，先落地可獨立驗證的資料庫層。
13. **重複收藏時「最近新增」不加列，只顯示「已收藏」提示**（PM 已接受）。提示須讓人知道沒有新增第二張卡，也沒有失敗；文字與樣式交給 Designer。
14. **`seed_chunk` 也加生成欄位 `chunk_key`**（v1.27 第五輪；Hansheng 2026-12-06 02:30 決定）。寫法與 `card` 相同：`text generated always as (public.card_chunk_key(chunk)) stored not null`。函式名稱維持 `card_chunk_key`（不另取中性名）：已定介面不因多用在一張表而改名。`seed_chunk` 是全域共用種子庫（無 `user_id`，主鍵是 `id`）。另加 `seed_chunk_norm_chunk_key_key unique (chunk_key)` 與非空檢查；不用既有名稱 `seed_chunk_chunk_key`（那是欄位 `chunk` 的 unique）。理由：600 筆種子已實測正規化 key 不重複，unique 把「不得有兩筆種子正規化成同一 key」鎖在資料庫；補位與 `seed_remaining` 才能用 `not exists (… c.chunk_key = s.chunk_key)`，不再多報。T-024／T-050 的 drift 比的是 JSON 與既有 insert 本文（欄位清單不含 `chunk_key`），加生成欄位不必改那些檔。

## 後果
- **migration（T-063）**：單一檔，同一個交易，順序＝函式 `card_chunk_key` → `card` 生成欄位 → `seed_chunk` 生成欄位 → （可選）對 `card` 去重 → 兩表的 unique 與非空檢查 → 函式 `create_card`；不用 `CONCURRENTLY`；時間戳記晚於 main 現有最新 migration，並早於 T-027a 的 `20261206013527`（§4.22.8）。
- **既有資料**：正式庫依文件沒有 `card` 資料，加約束前不需要去重；生成欄位對既有列會自動算出，所以**不需要 backfill 腳本**。將來若有重複的去重規則見 §4.22.9。
- **契約**：新端點 `POST /cards` 回 `{ card, alreadyCollected }`（`CreateCardResponseSchema`）；`CardSchema` **不加** `chunkKey`。請求 schema：`sourceType = 'news'` 時 `sourceSentence` 必填且非空，其餘選填（決定 11）。
- **其他寫入者**：`daily-prep` 種子轉卡以 `not exists (… c.chunk_key = s.chunk_key)` 排除已佔用同一 key 的種子；`insert` 用**不指定衝突目標**的 `on conflict do nothing` 當併發保險（§4.22.6）。`/evening/upgrade` 走同一個 `create_card`（`p_priority_new = true`），重複且仍是新卡時只標 `priority_new`，已進入學習則不更新。
- **任務單影響**（TechLead 派工前對照，§4.22.10）：新增前置子單 T-063（暫定）；T-027a 依賴它，`createCard` 走 `create_card` RPC（傳 `p_priority_new = false`）、不再含 chunk_key 的 migration；T-025b 的補位查詢與 `seed_remaining` 改用 `chunk_key` 的 `not exists`，`insert` 用不指定目標的 `on conflict do nothing`；T-024／T-050／t004 不必改（drift 與 fixture 不受生成欄位影響，無 `columns_are` 需同步）；T-040 的 upgrade 傳 `p_priority_new = true`，測試覆蓋三種情況；T-027a 的請求 schema 要改成 news 必填原句（現有 AC-T27-1 寫成一律選填，須對齊）；T-034 的 `createCard` 回傳型別、重複時不呼叫 `enrichCard`（AC-T34-7、TC-9 要改）與「最近新增」重複時不加列、只顯示「已收藏」提示（PM 已定案；文字與樣式為 Designer 待辦）；T-031 存 chunk 時也要處理 `alreadyCollected`。
- 風險與未驗證：PostgREST 對 `returns table` 含複合型別欄位的 `rpc` 回傳形狀未驗證（G2 後由 QA／SRE 用本機 `supabase start` 驗證，不同時回來改規格）；`pnpm build` 與 Deno 端不受 JSON 檔影響也未驗證；Supabase 正式資料庫的 collation 與 CLI 是否自動包交易未驗證（函式不依賴 collation，見 §4.22.3）；新聞原句的 DB CHECK 因 t004／t006 fixture 衝突本版不加（直接 insert 仍可能寫入無原句的 news 卡；`authenticated` 依現行權限可以這樣做，是否收回 INSERT 標不確定）。經由 `create_card` 的路徑已有前置檢查。上線前由 SRE 對各環境的 `seed_chunk` 與 `card` 做唯讀重複檢查，必須 0 列才套用 migration。

## 未採用
- **方案 A**（先查再比、409）與 **B1**（TS 計算，一般欄位）：見上表。
- **只加 unique、對 `lower(chunk)` 建表達式索引**：`lower()` 不處理連字號與頭尾符號，也依 collation；算法會分成兩份。
- **備援 trigger（`chunk_key` 為 null 時自動填值）**：讓既有 fixture 不用改，但對漏算的寫入者永遠開後門；B2 已經不需要它。
- **在 `CardSchema` 加 `chunkKey`**：所有回傳 `Card` 的端點與前端 mock 都要跟著改，沒有收益。
- **重複時合併新欄位**：預設不做（決定 9）；upgrade 只允許把新卡的 `priority_new` 從 false 設為 true（決定 10）。
- **upgrade 另走一步更新**（handler 先 `create_card` 再另下 `update`）：兩次往返不一定在同一交易，中間狀態可能已變，也容易漏寫 `state`／`due_date` 守衛；不採用。
- **把 Learning／Reviewing／Mastered 標成優先新卡，或重置為 Collected**：違反 AC-19（狀態不倒退），也不會讓該卡進入 §4.4 的新卡名單。
- **本版在 `public.card` 加「news 必須有原句」的 CHECK**：t004、t006 fixture 已有無原句的 news 列，加了會讓既有 pgTAP 失敗；種子轉卡與 upgrade 路徑本身沒有衝突。等 fixture 補上原句後可再走 G2 補上。
- **Unicode NFKC 與全形字轉換**：K1 已限制輸入為 ASCII 字母，轉換只會讓 TS 與 PG 的等價更難保證；全形輸入的行為見 §4.22.3 向量（鎖定現況，不是需求）。
