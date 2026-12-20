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

export {
  planNetwork,
  MAX_NETWORK_STATIONS,
  checkStationLayout,
  MIN_NETWORK_STATIONS,
  MIN_STATION_SPACING,
  TRACK_ROOM,
  traceRoute,
  traceBetween,
  hexitsBetween,
} from './planner';
export type {
  NetworkPlan,
  PlanOptions,
  PlanNode,
  NodeKind,
  PlannedStation,
  PlannedSubnet,
  PlannedJunction,
  PlanIssue,
  PlanIssueKind,
  StationLayoutProblem,
  TraceResult,
  Address,
  Point,
  Direction,
} from './planner';
