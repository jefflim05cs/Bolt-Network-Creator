import type { CoordinateError } from '../app';

/** User-facing text for a coordinate error. */
export function coordinateErrorMessage(error: CoordinateError, limit: number): string {
  switch (error) {
    case 'required':
      return 'Enter a coordinate.';
    case 'not-whole-number':
      return 'Must be a whole number.';
    case 'out-of-range':
      return `Must be between -${limit.toLocaleString('en-US')} and ${limit.toLocaleString('en-US')}.`;
  }
}
