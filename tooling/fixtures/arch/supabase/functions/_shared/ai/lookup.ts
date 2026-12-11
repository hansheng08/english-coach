// T-027a TC-11: _shared/ai code must not import config.
import { env } from '../config/env';
export const bad = env;
