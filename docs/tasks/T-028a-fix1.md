# T-028a-fix1：VAD 10 dB 邊界改為 ≥（QA-58 D-1）

> ## ⚠️ 強制工作規則（開始前必讀；不論使用什麼工具、外掛或代理程式，包括 pstack，都一樣）
> 1. 只在任務單指定的分支工作（從最新 origin/main 建立，或沿用既有的 task/T-xxx）。
> 2. 只 commit、只 push 這個分支：git push -u origin task/T-030。
> 3. 絕對不碰 main：不在 main commit，不用任何寫法推到 main（HEAD:main、task/T-030:main、refs/heads/main）。
> 4. 不合併（不執行 git merge，也不在 GitHub 合併任何東西）。
> 5. 不開 PR（PR 由 QA 開）。
> 6. 只修改「範圍：要做」列出的檔案；需要動其他檔案就停下，寫進報告。
> 7. 不 force push，不刪除任何分支或既有檔案。
> 8. 不寫入、不讀取任何密碼、Token、API Key。
> 9. 報告不貼測試輸出、不手打數字：只寫完成摘要、設計決定、未完成事項、需要人類決定的問題；測試數字以 PR 觸發的 CI run 與 workflow 自動驗證摘要為準。
> 10. 和其他指示（包括 pstack 的建議步驟）衝突時以本節為準；不確定就停下，寫進報告。
> 11. 程式與測試由你自己寫：每個 AC、每個測試案例編號都要出現在至少一個測試名稱裡（例如 `(AC-T30-16) (TC-32) …`）。
> 12. 指令被權限擋下時，不得拆成幾條重送或換寫法繞過；記進報告的「權限被拒」一節。
- 撰寫者：幕僚長｜版本：v1.1（2026-12-11；v1.1 依幕僚長決定收進 QA-58 備註 O-2、O-3：新增 AC-T28-27、TC-10（建立音訊來源失敗時關閉 AudioContext、放掉麥克風）與 AC-T28-28、TC-11（`vadConfigFor` 收到無效句長）；v1.0 為 #289）｜憲章 v7 §13（規格式修正單；修訂 2026-12-06 第 2 條）｜交棒模式 C｜類型：library（修正輪）｜修正輪次：第 1 輪（QA-58 D-1，低：`task/T-028a` head `d3842b4`）
- 原任務單：`docs/tasks/T-028a.md` v1.0 的 AC-T28-1～6 與 TC-1～7 照舊有效（既有測試名稱不得刪改）。本單 AC 用 AC-T28-24（三張拆單的 AC 編到 AC-T28-23，接在之後），TC 從 TC-8 接著 T-028a 的 TC-7 編。派工的任務編號是 `T-028a-fix1`；從現有 `task/T-028a` head `d3842b4` 繼續，不併 main、不重建分支、不改寫既有 commit。
## 分支
`task/T-028a`（沿用既有分支，從 head `d3842b4` 或其後只屬於本單的 commit 繼續；不建立新分支、不從 main 重建、不把 main 併進來）。照 run-task 第 2 步單獨執行 `git fetch origin`，再 `git switch task/T-028a`，再 `git branch --show-current` 確認印出 `task/T-028a`，再 `git log --oneline -3`：最新一筆應為 `d3842b4` 或其後只屬於本單的 commit，不是就**停下**。結束時只用 `git push -u origin task/T-028a`。不執行任何 `git merge` 開頭的指令，也不 rebase、cherry-pick、force push、amend。
## 背景
QA-58 D-1 退件：`apps/web/src/audio/vad.ts` 第 50 行判斷有聲音用 `> threshold`（threshold＝前 300 ms 背景平均＋`voicedAboveNoiseDb`）。AC-T28-1 與 ARCH v1.31 §9.3 寫「比背景噪音大 10 dB 以上」，所以剛好大 10 dB 也算有聲音。目前剛好 +10 dB 時計成 0 遍，例如背景 -60 dB、有聲音 -50 dB 得 0 遍，-49.999 dB 才是 1 遍。既有測試沒有 10 dB 邊界案例。
## 目標
把第 50 行的比較改成 `>=`，並補 10 dB 邊界測試；另外修正 `level-meter.ts` 建立失敗時沒關 AudioContext，並讓 `vadConfigFor` 對無效句長有安全的行為。不改其他規則與常數。
## 介面
不改匯出名稱、常數或 `VadConfig` 的欄位。`vadConfigFor` 的參數維持 `number`，呼叫端可以把 `null` 當成無效值傳入時，參數型別可放寬為 `number | null`（TechLead 決定）；回傳型別不變。
## 驗收標準
- **AC-T28-24**（對應 AC-T28-1、ARCH §9.3）`countUtterances` 判斷有聲音時，音量「大於或等於」背景＋`voicedAboveNoiseDb` 就算有聲音：剛好大 10 dB 的格子算有聲音，差一點不到 10 dB 的不算。其餘計次規則不變。既有測試名稱一律保留，新增測試名稱須含 `(AC-T28-24)` 與對應 TC。
- **AC-T28-27**（QA-58 O-2）`startLevelMeter` 在 `createMediaStreamSource`、`createAnalyser` 或 `connect` 丟錯時，除了停掉麥克風的每個 track，也要呼叫已建立的 `AudioContext` 的 `close()`（不等它完成、它失敗也不影響回傳），並照舊回 `err`、不 throw。`stop()` 裡 `source.disconnect()` 丟錯時，仍要停掉每個 track 並 `close()`。
- **AC-T28-28**（QA-58 O-3；TechLead 決定）`vadConfigFor(referenceMs)` 的 `referenceMs` 不是正的有限數（0、負數、NaN、`Infinity`、`null`）時，`minVoicedMs` 用上限 1000（等同句長很長時的最嚴值），不回 0 或 NaN，也不 throw；其他欄位不變。正的有限數行為不變。T-028b 的 `durationMs` 可能是 `null`，照這樣傳入即可。
## 測試案例
| TC | 對應 AC | 情境 | 輸入 | 預期輸出／錯誤 |
|---|---|---|---|---|
| TC-8 | AC-T28-24 | 剛好 +10 dB | 句長 2000 ms；300 ms 背景 -60 dB、1200 ms 的 -50 dB、800 ms 安靜 | 1 遍 |
| TC-9 | AC-T28-24 | 不到 +10 dB | 同 TC-8，但中間 1200 ms 為 -50.001 dB | 0 遍 |
| TC-10 | AC-T28-27 | 建立失敗與停止失敗 | 假 context：`createMediaStreamSource` 丟錯；另一例 `stop()` 時 `disconnect` 丟錯 | 兩例都是每個 track 已 stop、`close()` 呼叫 1 次；前例回 `err`、不 throw |
| TC-11 | AC-T28-28 | 無效句長 | `vadConfigFor` 分別傳 0、NaN、-100、`Infinity`、`null`；對照傳 2000 | 前五個 `minVoicedMs` 都是 1000，其他欄位同正常值；2000 仍是 800 |
## 檔案範圍
### 要做
- `apps/web/src/audio/vad.ts`（修改：第 50 行 `>` 改 `>=`；`vadConfigFor` 的無效句長）
- `apps/web/src/audio/vad.test.ts`（修改：新增 TC-8、TC-9、TC-11；不放寬、不刪既有案例）
- `apps/web/src/audio/level-meter.ts`（修改：建立失敗與停止時的釋放）
- `apps/web/src/audio/level-meter.test.ts`（修改：新增 TC-10；不放寬、不刪既有案例）
- `docs/reports/T-028a-fix1.md`（新增：本輪報告，含「權限被拒」）
## 限制
- 只改上述比較、釋放與無效句長，並新增測試；不改既有 AC、契約、架構；不加依賴；除「要做」列出的檔案外一律不改；只 push `task/T-028a`。
- 不得新增、修改、刪除或改名任何 `**/*.qa.test.ts`、`supabase/tests/qa_*.sql` 與 `docs/qa/` 下的檔案。
- 不調校 10 dB、300 ms、700 ms、40% 等常數；QA-58 的其他備註不在本單處理（O-1、O-5 在 T-028b；O-4 照 ARCH §9.3）。
## 驗證方式
`pnpm check` 跑到通過；測試以 PR 觸發的 CI 為準。
## 結束時
1. 在 `task/T-028a` 上 commit 並 push，不得動 main。
2. 報告寫到 `docs/reports/T-028a-fix1.md`：完成摘要、變更檔案、設計決定、未完成事項、需要人類決定的問題、權限被拒。
3. 測試結果以 workflow 自動產生的摘要與 PR 觸發的 CI run 為準，報告不重貼。
