# ADR-024：預設 TTS 改為 Gemini（gemini-3.8-flash-tts、WAV）、保留 Azure 切換，以及 tts 快取 30 天清除
- 狀態：**提議**（隨 ARCHITECTURE v1.33 的 [G2] PR；Hansheng Merge 即核准）｜日期：2026-12-22｜提出：Architect
- 相關：PRD AC-04、AC-05、AC-06、AC-10、AC-17、AC-24、AC-25、Q-43；ARCHITECTURE v1.33 §4.12.1、§4.12.2、§4.12.6（新增）、§4.12.7（新增）、§4.13.4、§4.15.1、§4.19、§5.0.3、§5.1、§5.3、§5.4.7（新增）、§5.9.4、§7.1、§10；ADR-003、ADR-004、ADR-007、ADR-012、ADR-015、ADR-016、ADR-018、ADR-020、ADR-021
- 來源：Hansheng 指示把預設 TTS 換成 Gemini（gemini-3.8-flash-tts），保留額度不夠時切回 Azure Neural TTS 的能力；v0.1.0 正式部署不設 Azure 金鑰，TTS 直接共用既有的 GEMINI_API_KEY（不新增第二把 Gemini 金鑰）。Hansheng 已核准本 ADR 的設計：WAV、5 MB、30 個內建語音、預設 gemini:Kore、tts 30 天自動清除。

## 背景
- 目前預設 TTS 是 Azure Neural TTS（ADR-004），但正式環境不設 Azure 金鑰，預設設定下 /tts 會回 not_configured。
- 憲章 §9「先實驗再凍結」：供應商行為要先實測再寫進規格。2026-12-22 用正式的 GEMINI_API_KEY 做了實測（唯讀，沒有改 repo）。

## 實測（2026-12-22，REST v1beta，單次呼叫）
| # | 呼叫 | HTTP | 延遲 | 回應 mimeType | 解碼後大小 | 音訊長度 |
|---|---|---|---|---|---|---|
| 1 | GET /v1beta/models | 200 | — | — | — | 清單含 gemini-3.8-flash-tts、gemini-3.8-flash-lite-tts、gemini-3.1-flash-tts-preview、gemini-2.5-flash-preview-tts、gemini-2.5-pro-preview-tts |
| 2 | gemini-3.8-flash-tts，"break down"，Kore，預設 | 200 | 1,754 ms | audio/wav | 39,440 B | 0.66 s |
| 3 | gemini-3.8-flash-tts，"We need to break down the problem step by step."，Kore，預設 | 200 | 2,363 ms | audio/wav | 140,240 B | 2.76 s |
| 4 | 同上，舊寫法 prebuiltVoiceConfig.voiceName | 200 | 2,313 ms | audio/wav | 146,000 B | 2.88 s |
| 5 | 同上，Puck | 200 | 2,614 ms | audio/wav | 158,480 B | 3.14 s |
| 6 | 同上，擴充語音庫 en-gb-tutor-1 | 200 | 2,428 ms | audio/wav | 176,240 B | 3.51 s |
| 7 | 同上，responseFormat.audio.mimeType = AUDIO_MP3 | 200 | 2,542 ms | audio/mp3; rate=44100; channels=1 | 54,580 B | 約 2.93 s |
| 8 | 同上，AUDIO_L16 | 200 | 2,423 ms | audio/l16; rate=24000; channels=1 | 144,480 B | 3.01 s |
| 9 | 同上，responseMimeType = audio/mp3 或 audio/wav | 400 | 約 115 ms | — | — | allowed mimetypes are text/plain, application/json… |
| 10 | 同上，mimeType = audio/mp3 或 AUDIO_OPUS | 400 | 約 88 ms | — | — | Invalid value at …response_format.audio.mime_type |
| 11 | 同上，走 /v1 | 400 | 87 ms | — | — | Unknown name "speechConfig" at 'generation_config' |
| 12 | 同上，不存在的語音名稱 | 400 | 130 ms | — | — | Request contains an invalid argument. |
| 13 | gemini-3.8-flash-lite-tts，句子，預設 | 200 | 1,829 ms | audio/wav | 177,200 B | 3.53 s |
| 14 | gemini-3.1-flash-tts-preview，句子，預設 | 200 | 3,249 ms | audio/l16; rate=24000; channels=1 | 180,480 B | 3.76 s |
| 15 | 不存在的模型 gemini-3.8-flash-tts-preview | 404 | 122 ms | — | — | … is not found for API version v1beta … |

- WAV 內容：PCM、format 1、單聲道、24,000 Hz、16-bit。RIFF 之後依序是 fmt（16 B）、data，**data 之後還有一個 C2PA 區塊（實測 7,708 B）**。例：#3 全檔 140,240 B，data 132,480 B，44＋132,480＋8＋7,708＝140,240。所以時長要用 data 區塊大小算，不能用全檔大小。
- GET /v1beta/voices（3 頁）：官方列出的 30 個內建語音都在，全部是 en-US、General American；性別欄位：女聲 13 個、男聲 16 個、Pulcherrima 是 neutral。
- 官方文件（ai.google.dev，2026-12-22 讀取）：3.8 TTS 只能用 v1beta；單次請求預設回 WAV；格式表只列 AUDIO_WAV、AUDIO_L16、AUDIO_MULAW、AUDIO_ALAW（**AUDIO_MP3 文件沒寫，只有實測**）；rate-limits 頁沒有列 3.8 TTS 的 RPM／RPD，要看 AI Studio 儀表板；定價頁免費層免費、內容用於改善產品。
- 沒有遇到 429，所以 Gemini TTS 的 429 內容格式**未驗證**。延遲都是單次量測，p95 **未驗證**。

## 選項
### 音訊格式
| 選項 | 做法 | 優點 | 缺點 | 判斷 |
|---|---|---|---|---|
| A | WAV（預設輸出，不指定格式） | 官方支援；時長可由 data 區塊精確算出；瀏覽器 <audio> 可播 | 每秒約 48 KB，比 MP3 大約 2.6 倍；要解析 RIFF；2 MB 上限不夠放 1,000 字元上限的音訊 | **採用**（Hansheng 決定） |
| B | MP3（AUDIO_MP3） | 檔案小；路徑、時長公式都不用改 | 官方文件沒列，之後可能失效 | 不採用 |
| C | 原始 PCM（AUDIO_L16）再自己加 WAV 檔頭 | 沒有 C2PA | 要自己組檔頭，沒有好處 | 不採用 |

### 模型
| 選項 | 判斷 |
|---|---|
| gemini-3.8-flash-tts | **採用**（Hansheng 指定）；存在且實測成功 |
| gemini-3.8-flash-lite-tts | 不採用為預設；官方定位是高流量、低成本，之後若額度不足可再評估（要另開變更） |
| gemini-3.1-flash-tts-preview | 不採用；官方標為舊 preview，預設回原始 PCM |

### 快取命中時 WAV 的時長
| 選項 | 做法 | 判斷 |
|---|---|---|
| 1 | 用 metadata.size 套 48 kbps 公式 | 不採用：WAV 每秒 48,000 B，算出的時長約大 8 倍，跟讀語速比（AC-06）會錯 |
| 2 | metadata.size 扣掉固定的檔頭與 C2PA 大小 | 不採用：C2PA 大小是否固定**不確定**（只看過 2 個樣本） |
| 3 | 在 Storage 自訂 metadata 存時長 | 不採用：上傳時能不能寫自訂 metadata、list 會不會回傳，**未驗證**；多一個會和內容不一致的來源 |
| 4 | WAV 物件改為下載整個物件，解析 RIFF data 區塊 | **採用**：精確；一句約 40～180 KB。Storage 能不能只下載前面一段（Range）**未驗證**，不依賴 |

### 清除
| 選項 | 判斷 |
|---|---|
| 不清除（現況） | 不採用：WAV 較大，一年累積比 MP3 多 |
| 擴充 purge-audio，刪除建立超過 30 天的 tts 物件，並把 daily_plan、card 指向它的捷徑設回 null | **採用**（Hansheng 決定納入） |
| 另開新的清除函式與排程 | 不採用：多一個函式、一個排程與一組 Vault 呼叫，沒有好處 |

## 決定
1. **預設 TTS 供應商改為 gemini**，模型固定 gemini-3.8-flash-tts（不放進設定），共用 GEMINI_API_KEY。Azure Neural TTS 保留：設定頁可以手動切回 azure-speech（需要 Azure 金鑰與 region）；不自動切換（ADR-003）。
2. **預設語音 gemini:Kore**；VOICE_IDS 加入官方 30 個內建語音（gemini: 前綴），設定頁下拉同一張實作單一併處理。
3. **Gemini 輸出 WAV**：路徑副檔名 .wav、修復副本 .r1.wav；Azure 維持 .mp3、.r1.mp3。tts bucket 上限由 2 MB 提高到 5 MB（5,242,880 B）。
4. **WAV 時長**：解析 RIFF，取 data 區塊大小，durationMs = Math.round(dataBytes / 48)；忽略 data 之後的 C2PA。快取命中時 WAV 要下載物件再解析。
5. **tts 30 天清除**：purge-audio 多一個 tts 階段，刪除 storage.objects.created_at 早於 now − 30 天的 tts 物件；刪之前先把 daily_plan.shadow_items[*].tts_path 與 card.tts_path 指向這些物件（含對應的修復副本）的值設為 null。
6. **已存設定**：資料庫已明確存了 tts 的使用者不會因為改預設值而改變；不在 migration 裡改使用者設定。是否需要一次性修正，由 SRE 查正式環境後交 Hansheng 決定。

## 後果
- 好處：正式環境沒有 Azure 金鑰也能朗讀；WAV 時長精確；Azure 仍可手動切回。
- 代價：WAV 較大，所以要提高 bucket 上限並加 30 天清除；WAV 快取命中多一次下載；/tts 時間預算可能要調整（**未驗證**）。
- PRD AC-24／Q-43 寫的預設語音是 Ava（azure:en-US-AvaNeural），要由 PM 更新（G1）；ARCHITECTURE 不改 PRD。
- 已被 settings 寫入 tts.provider = 'azure-speech' 的使用者，在沒有 Azure 金鑰時仍會 not_configured（見決定 6）。
- Gemini TTS 免費層 RPD／RPM **不確定**；和 LLM 共用同一個專案額度是否互相影響**不確定**。
