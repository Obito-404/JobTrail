import { setting } from '../core.mjs';

export const runTimeout = 45 * 60_000;
export const readPlan = db => setting(db, 'automationPlan', null);
export const readState = db => setting(db, 'automationState', { runs: [], issues: [], last: {} });
