/**
 * Station rules: limits, naming and coordinate validation.
 *
 * Pure functions only. Nothing here knows about React, the DOM or app state.
 */

/** Most stations a Wave Bolt network can hold: 15 subnets × 15 stations. */
export const MAX_STATIONS = 225;

/**
 * Largest allowed absolute X or Z value (inclusive), matching Minecraft's
 * ±30,000,000 world limit.
 */
export const COORDINATE_LIMIT = 30_000_000;

/** The horizontal axes a station is placed on. */
export type Axis = 'x' | 'z';

/** Why a coordinate entry was rejected. */
export type CoordinateError = 'required' | 'not-whole-number' | 'out-of-range';

export type CoordinateResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly error: CoordinateError };

// An optional sign followed by digits. Rejects decimals, exponents, hex, etc.
const WHOLE_NUMBER = /^[+-]?\d+$/;

/**
 * Parses what the user typed into a coordinate field.
 * Surrounding whitespace is ignored; anything other than a whole number
 * within ±{@link COORDINATE_LIMIT} is an error.
 */
export function parseCoordinate(text: string): CoordinateResult {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, error: 'required' };
  if (!WHOLE_NUMBER.test(trimmed)) return { ok: false, error: 'not-whole-number' };

  const value = Number(trimmed);
  if (Math.abs(value) > COORDINATE_LIMIT) return { ok: false, error: 'out-of-range' };

  // Normalise -0 to 0.
  return { ok: true, value: value === 0 ? 0 : value };
}

/**
 * Name of the station at a position in the list (0-based).
 * Names follow list order, so removing a station renames the ones after it.
 */
export function stationName(index: number): string {
  return `Station ${index + 1}`;
}

/** Whether another station may be added to a list of `count` stations. */
export function canAddStation(count: number): boolean {
  return count < MAX_STATIONS;
}
