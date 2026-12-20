import { describe, expect, it } from 'vitest';
import {
  COORDINATE_LIMIT,
  MAX_STATIONS,
  canAddStation,
  parseCoordinate,
  stationName,
} from '../../src/core';

describe('parseCoordinate', () => {
  it.each([
    ['0', 0],
    ['42', 42],
    ['-42', -42],
    ['+7', 7],
    ['  15  ', 15],
    ['-0', 0],
    ['007', 7],
    [String(COORDINATE_LIMIT), COORDINATE_LIMIT],
    [String(-COORDINATE_LIMIT), -COORDINATE_LIMIT],
  ])('accepts %j as %d', (text, value) => {
    expect(parseCoordinate(text)).toEqual({ ok: true, value });
  });

  it.each(['', '   '])('rejects blank %j as required', (text) => {
    expect(parseCoordinate(text)).toEqual({ ok: false, error: 'required' });
  });

  it.each(['1.5', '1.0', '1e3', '0x10', 'abc', '12a', '-', '+', '1 2', '--1', 'Infinity'])(
    'rejects %j as not a whole number',
    (text) => {
      expect(parseCoordinate(text)).toEqual({ ok: false, error: 'not-whole-number' });
    },
  );

  it.each([String(COORDINATE_LIMIT + 1), String(-COORDINATE_LIMIT - 1), '99999999999999999999'])(
    'rejects %j as out of range',
    (text) => {
      expect(parseCoordinate(text)).toEqual({ ok: false, error: 'out-of-range' });
    },
  );
});

describe('stationName', () => {
  it('numbers stations from 1 in list order', () => {
    expect(stationName(0)).toBe('Station 1');
    expect(stationName(224)).toBe('Station 225');
  });
});

describe('canAddStation', () => {
  it('allows adding up to the 225 station limit', () => {
    expect(MAX_STATIONS).toBe(225);
    expect(canAddStation(0)).toBe(true);
    expect(canAddStation(224)).toBe(true);
    expect(canAddStation(225)).toBe(false);
  });
});
