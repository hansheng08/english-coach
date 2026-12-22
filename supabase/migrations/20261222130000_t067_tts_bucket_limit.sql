-- T-067（ARCHITECTURE §4.12.6、ADR-024）：Gemini TTS 輸出 WAV，1,000 字元約 3.4 MB，tts bucket 上限由 2 MB 改為 5 MB。
-- 只改 file_size_limit；不改 policy、不加 RPC、不改使用者設定。
update storage.buckets set file_size_limit = 5242880 where id = 'tts';
