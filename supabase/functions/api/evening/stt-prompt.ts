/** 晚上作答的贅詞 prompt（ARCHITECTURE §5.7.2、ADR-004）：示範保留 um／uh，Whisper 才不會省略。內容由 ARCHITECTURE 定，改內容＝改 ARCH。 */
export const EVENING_STT_PROMPT = 'Um, so, uh, I think we should, like, you know, ship it. Hmm, I mean, uh, the deadline is, um, next week.';

/** STT 逾時（§6 第 6 點）。 */
export const EVENING_STT_TIMEOUT_MS = 25_000;
