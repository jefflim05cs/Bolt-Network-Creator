/**
 * Public API of the core layer. app/ imports from here, never from deeper files.
 */
export {
  MAX_STATIONS,
  COORDINATE_LIMIT,
  parseCoordinate,
  stationName,
  canAddStation,
} from './network/stations';
export type { Axis, CoordinateError, CoordinateResult } from './network/stations';
