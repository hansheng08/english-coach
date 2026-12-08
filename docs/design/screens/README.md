# 畫面規格（D2a、D2b 第 1、2 批）
每個畫面：原型檔、用途、手機 360 與電腦 1280 版面、狀態、互動、對應 AC。截圖在 `shots/<畫面>-<mobile-360|desktop-1280>-<light|dark>.png`（跟隨系統、系統為淺／深時拍的完整頁）。

| 規格 | 原型 | 流程 |
|---|---|---|
| [login.md](login.md) | `login.html`；錯誤狀態 `login-empty.html`、`login-server.html`、`login-offline.html` | 登入 → 首頁；登入錯誤 |
| [home.md](home.md) | `index.html`（晚上尚未開始，有履歷引用）；`index-evening-nocite.html`（晚上尚未開始，`citedExperience` 為 null）；`index-evening-progress.html`／`-done`／`-alldone`（晚上進行中、晚上完成、三段都完成）；`index-evening-noquestion.html`（計畫已就緒但今晚題目為 null）；`index-evening-all-skipped.html`／`-skipped-unentered`／`-step1-done-skipped`（晚上有跳過、沒有下一步：已進入、還沒進入、第 1 步完成）；`index-morning-all-skipped.html`（早上兩步都跳過）；`index-morning.html`／`-progress`／`-done`；`index-noon.html`／`-progress`／`-done`；`index-noon-short.html`（N＝12，「今天只有 12 張」）；`index-noon-zero-open.html`（0 張尚未打開）、`index-noon-zero.html`（0 張已完成，焦點為晚上）；`index-noon-list-failed.html`／`-retrying`／`-pending`（中午名單沒凍結三態）；`index-noon-simplified.html`、`index-noon-simplified-short.html`（已凍結簡化版；後者 N＝12）；「跳過」送出中／失敗 `index-skip-sending.html`、`index-skip-failed.html`（§5）；統計載入中／失敗 `index-stats-loading.html`、`index-stats-error.html`（§6） | 首頁今日任務（早／中／晚焦點卡與問候語） |
| [morning.md](morning.md) | `news.html` → `shadow.html`；本次備料名稱一行 `news-prep-meta.html`；閱讀頁狀態增補（v1.9.0）：反白查詢 `news-lookup-loading.html`、`news-lookup.html`、`news-lookup-error.html`，收錄卡 `news-collected.html`，重複收藏 `news-chunk-duplicate.html`，播放中 `news-playing.html`，聆聽中 `news-listening.html`，麥克風被拒 `news-mic-denied.html` → `mic-help.html` | 早上閱讀 → 跟讀闖關 |
| [noon.md](noon.md) | `review.html` → `review-order.html`；`review-recall.html`／`-cloze`／`-meaning` → `review-recall-answer.html`／`review-recall-meaning-answer.html`（自行回想）；`review-short.html`（模式 B）；`review-zero.html`（0 張，打開即完成）；`review-simplified.html`／`review-simplified-short.html`（簡化版；後者另有「今天只有 12 張」）；`review-frozen-short.html`、`review-frozen-zero.html`（已凍結、無「重試」）；`add-card.html` → `add-card-stream.html` → `add-card-ready.html`（或 `add-card-partial.html`）→ `add-card-saved.html`；重複收藏 `add-card-duplicate.html`（§3a）；錯誤 `add-card-error.html` | 中午複習（一步）；今天只有 N 張；簡化版原因句；新增字卡（隨時可用） |
| [evening.md](evening.md) | `evening.html`（還沒有履歷：`evening-noresume.html`）→ `evening-record.html` → `diagnosis.html` → `retell.html` → `retell-cue.html` → `result.html`；`result-milestone.html`／`-seen`／`-60` | 晚上口說；M2 里程碑 |
| [../pwa.md](../pwa.md) | `notice-offline.html`、`notice-offline-cold.html`、`notice-update.html`、`preview-banner.html`、`preview-banner-unknown.html`、`pwa-icons.html` | 斷線、新版、預覽假資料提示；manifest 與圖示 |
| [prep.md](prep.md) | `home-prep-pending.html`、`home-prep-failed.html`、`home-prep-failed-evening.html`（晚上小標、名單已凍結）、`home-prep-failed-noon-missing.html`（早上、中午名單沒凍結）、`home-prep-failed-evening-noon-missing.html`（晚上、中午名單沒凍結）、`news-fallback.html`、`news-fallback-reason.html`（供應商原因＋名稱一行，§4） | 素材準備中／沒備好／改用舊文章；計畫失敗且中午名單沒凍結；時段列用字（§3） |
| [errors.md](errors.md) | `error-quota.html`、`error-paid-cap.html`；麥克風說明 `mic-help.html`（§4） | 錯誤卡；免費額度用完、付費上限用完；麥克風被拒（早晚共用） |
| [dashboard.md](dashboard.md) | `records.html`；載入中 `records-loading.html`、失敗 `records-error.html`（T-045 前的子頁切換） | 紀錄：儀表板＋打卡日曆；載入與失敗 |
| [growth.md](growth.md) | `growth.html`；`log.html` → `log-detail.html` | 紀錄：成長曲線；練習紀錄 |
| [resume.md](resume.md) | `resume-empty.html` → `resume-generating.html` → `resume.html`（短檔名、混合計數；`#del` 刪除確認）→ `resume-deleted.html`；`resume-long-name.html`、`resume-pii-zero.html`、`resume-pii-one.html`；設定長檔名 `settings-resume-long.html`、還沒上傳 `settings-resume-empty.html` | 履歷上傳、題目、刪除；檔名與去個資計數（T-036） |
| [settings.md](settings.md) | `settings.html`；錯誤狀態 `settings-error.html`；履歷列還沒上傳 `settings-resume-empty.html`、長檔名 `settings-resume-long.html` | 設定：外觀、時段、複習間隔、供應商、付費、履歷、帳號 |
| [theme.md](theme.md) | 任一頁 `#account`、`system.html` | 主題三段切換 |
| [nav.md](nav.md) | （共用殼，不另做原型頁） | 主導覽：哪些頁用 `.tabbar`／`.dnav`、哪些只用 `.navbar`；選中態；圖示；「紀錄」過渡期 |

- 元件展示：`../prototype/screens/system.html`。D2b 佔位：`later.html`（字卡清單與搜尋；本版不設字卡分頁、不成為產品分頁根，見 [nav.md](nav.md) §6）。
- **主導覽（以 [nav.md](nav.md) 為準，解消舊文衝突）：** 不是每一頁都放底部分頁。分頁根（首頁各態、紀錄的儀表板／成長曲線／練習紀錄清單、設定）手機用 `.tabbar`、電腦用 `.dnav`；子頁（早上閱讀／跟讀闖關、中午複習、新增字卡、晚上流程、履歷、練習紀錄明細、額度錯誤等）手機與電腦都只用頂部 `.navbar`（返回＋標題＋頭像），不放 `.dnav`。登入兩種導覽都不放。本版分頁是今天／紀錄／設定（「紀錄」在 T-044 前停用）；分頁目的地仍是今天 `index.html`、紀錄 `records.html`、設定 `settings.html`。右上頭像開「帳號與外觀」。電腦分頁根才有頂部導覽＋右側 rail。
