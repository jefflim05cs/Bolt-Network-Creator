/** Public API of the network planner. */
export { planNetwork, MAX_NETWORK_STATIONS } from './plan';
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
} from './plan';
export { checkStationLayout, MIN_NETWORK_STATIONS, TRACK_ROOM } from './input';
export type { StationLayoutProblem } from './input';
export { MIN_STATION_SPACING } from './components';
export { traceRoute, traceBetween } from './trace';
export type { TraceResult } from './trace';
export { hexitsBetween } from './routing';
export type { Address } from './routing';
export type { Point, Direction } from './geometry';
