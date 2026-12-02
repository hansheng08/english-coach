# 中午名單沒備好／簡化版 — 設計筆記

日期：2026-12-02（台北）。分支 `design/noon-list-failed`，接在已合併的 #197（main `25c7cb8`）之後。DESIGN v1.8.6。

本頁是對照筆記（ARCH 出處、PM 裁定、enum 對表），畫面規格以 `home.md`、`prep.md`、`noon.md` 為準。

## 依據

- ARCH v1.22（#201，已合併，`0fb6919`）§4.14.6、§5.9.1 中午段、§5.9.2 `step = 'noon'`：計畫與中午名單獨立；凍結旗標 `noon_prepared_at`；`POST /noon/today { retry?: boolean }`；開中午不自動重算。
- ARCH v1.23（PR #206，已合併，merge `5d42c3e`）：在 `NoonToday.ready` 與 `DailyPlan.ready` 加上可空的 `noonFallbackReason`。開分支時尚未進 main，提交前已合併，對表與合併後正文一致。
- PM 裁定（2026-12-02，台北）：
  - **18:53**：AC-08 例外選 (b)：中午名單沒備好時顯示「沒備好」卡＋「重試」鈕；不改 PRD。
  - **19:34**：（#201 合併後開本 D2 的已決定項）開啟中午不自動重算；沒有 LLM 的路徑不是中午失敗，凍結後要註明簡化版原因；凍結後不放「重試」。
  - **19:42**：核准收窄 #197 的 C（三點）；時段列不可死點；已凍結中午頁的簡化版／N＜25／0 張文案，兩句並排時簡化版在上。

## `noonFallbackReason` 對表

模板：「今天題目是簡化版：{原因}」。只在 `ready` 且值非 `null` 時顯示。

| `noonFallbackReason` | 畫面一句 |
|---|---|
| `settings_read_failed` | 今天題目是簡化版：今天讀不到你的設定。 |
| `usage_read_failed` | 今天題目是簡化版：今天無法確認本月用量。 |
| `no_consent` | 今天題目是簡化版：付費供應商要先在設定頁同意並設定每月上限。 |
| `monthly_cap_reached` | 今天題目是簡化版：本月付費上限已用完。 |
| `resolve_failed` | 今天題目是簡化版：今天沒有可用的語言模型。 |
| `llm_batch_failed` | 今天題目是簡化版：今天題目的語言模型沒有回應。 |
| 解析層 `'unknown'`（伺服器不得寫入或輸出） | 今天題目是簡化版：今天題目改用基本題型。 |
| `null` 或缺鍵 | 不顯示這句。 |

優先順序（#206，管線短路、先發生的勝出）：`settings_read_failed` ＞ `usage_read_failed` ＞ `no_consent` ＞ `monthly_cap_reached` ＞ `resolve_failed` ＞ `llm_batch_failed`。T-061a 階段一律 `null`，不顯示簡化版。不寫「改用免費」，不暗示當天還能升級成完整題。

## 依賴／不確定

- 產品規則已決定，沒有未決項。
- 產品規則與 enum 對表已對上合併後的 ARCH v1.23，沒有未決項。
- DESIGN 版本：本單為 v1.8.6，避開 #199（T-036，head `18c6bc8`，使用 v1.8.4／v1.8.5，標題為 v1.8.5，預期先合併）。
