import type { CoordinateError, GenerateProblem } from '../app';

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

/** "A", "A and B", "A, B and C". */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** User-facing text for a reason the network cannot be generated yet. */
export function generateProblemMessage(problem: GenerateProblem): string {
  switch (problem.kind) {
    case 'too-few-stations':
      return `Add at least ${problem.min} stations to generate a network.`;
    case 'invalid-coordinates':
      return 'Fix the coordinate errors above.';
    case 'same-position':
      return `${listNames(problem.stations)} are at the same position.`;
    case 'too-close':
      return `${listNames(problem.stations)} are too close: stations must be at least ${problem.min} blocks apart in X or Z.`;
    case 'boxed-in':
      return `${problem.station} has no room for its track: another station is in the way on every side. Leave ${problem.room} blocks clear on at least one side.`;
  }
}
