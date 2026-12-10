// T-027a TC-11 legal example: _shared/ai code may import zod and domain.
import { z } from 'zod';
import '@english-coach/domain';
export const goodImports = z.string();
