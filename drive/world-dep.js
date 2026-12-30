// Small re-export so the world modules read quality presets in one place.
import { QUALITY } from './settings.js';
export { clamp, lerp, damp, smooth, U } from './shared.js';
export const QUALITY_ = q => typeof q === 'object' && q ? q : QUALITY[q] || QUALITY.high;
