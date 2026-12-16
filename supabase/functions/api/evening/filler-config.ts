// 贅詞規則設定（ARCHITECTURE §4.23.2、§4.23.6）。不放進 settings、不從請求讀；A-002 若判定短停頓不可靠，只改 `gapMode`。
import type { FillerRulesConfig } from '@english-coach/domain';

export const FILLER_RULES_CONFIG: FillerRulesConfig = { rules: 'filler-rules-v1', gapMode: 'timestamps' };
