# Architecture

Bolt Network Creator is a TypeScript web app built with React and Vite.

## Layers

The code in `src/` is split into three layers. Dependencies only point downward.

```
ui/    React views. Shows state, turns user input into commands.
 │
 ▼
app/   Application state and commands. The only thing ui/ talks to.
 │
 ▼
core/  The program's rules, as pure TypeScript. No React, no DOM, no browser APIs.
```

| Layer | May import | Must not import |
|---|---|---|
| `core/` | other `core/` files | `app/`, `ui/`, React, browser globals |
| `app/` | `core/` | `ui/`, React |
| `ui/` | `app/`, React; `core/` for types only | `core/` values |

These rules are enforced by ESLint (`eslint.config.js`): breaking one fails
`npm run lint`. Keeping `core/` free of browser code also means its tests run
in plain Node.

Each layer exposes its public API through an `index.ts`. Other layers import
from that file, not from the files inside.

## Folders

```
src/
├─ core/
│  ├─ network/stations.ts   station limit, naming, coordinate validation
│  ├─ planner/              turns station coordinates into a network plan (see below)
│  └─ index.ts              public core API
├─ app/
│  ├─ store.ts              minimal observable store (immutable state)
│  ├─ state.ts              AppState shape (current page, stations) and initial state
│  ├─ commands.ts           actions the UI can trigger
│  ├─ selectors.ts          state shaped for display (rows, errors, limits)
│  ├─ pageUrl.ts            keeps the current page in the URL hash
│  └─ index.ts              createApp() and the public app API
├─ ui/
│  ├─ AppContext.tsx        provides the app to views; useApp / useAppState hooks
│  ├─ App.tsx               root view: shows the current page
│  ├─ messages.ts           user-facing text for errors
│  └─ views/
│     ├─ StationListView.tsx  first page: the station list
│     └─ NetworkView.tsx      the generated network page
└─ main.tsx                 entry point: creates the app, connects the URL, mounts the UI
tests/
├─ core/                    unit tests, Node
├─ app/                     command and selector tests, Node
└─ ui/                      view tests, jsdom
```

## Data flow

1. A view calls a command, for example `commands.setStationCoordinate(id, 'x', '-128')`.
2. The command applies the rules from `core/` and replaces the state in the store.
3. The store notifies subscribers; `useAppState` re-renders the views.
4. Views read display-ready data through selectors, for example `selectStationList(state)`,
   which supplies each row's name and any coordinate error.

State is never mutated. Each command builds a new state object, and a command
that changes nothing keeps the old one, so subscribers are not notified.

## Pages

The app has two pages, and `page` in the state says which one is showing:

- `stations`: the station list, shown first. Its Generate Network button
  opens the network page. The button is disabled, with the reasons listed
  under it, until the stations pass the checks below.
- `network`: the generated network. It is empty for now, apart from a button
  back to the station list.

`commands.showPage(page)` switches between them. The stations are kept when
the page changes. It does not open the network page while the checks fail.

The app is one HTML file. Each page still has its own address, so the
browser's back and forward buttons switch pages:

| Page | Address |
|---|---|
| `stations` | the app's address, with no hash |
| `network` | the app's address followed by `#/network` |

`connectPageToUrl` in `app/pageUrl.ts` keeps the two in step. `page` in the
state stays the single source of truth: the URL only mirrors it.

- Changing page adds a browser history entry.
- When the address changes (back, forward, or a typed address), the page it
  names is requested through `showPage`, so the station checks still apply.
  If the request is refused, the address is corrected to the page showing.
- Unknown addresses open the station list.
- Stations are only kept in memory, so reloading the page or opening
  `#/network` in a new tab starts again on an empty station list.

Hash addresses need no server support, which suits a static host such as
GitHub Pages.

## Stations

- Coordinates are stored as the text the user typed, so an invalid entry stays
  visible with its error. `core/` parses it with `parseCoordinate`.
- A valid coordinate is a whole number from -30,000,000 to 30,000,000.
- Names are not stored. `stationName(index)` derives "Station N" from the
  position in the list, so removing a station renames the ones after it.
- Rows carry an internal id that is never shown and never reused in a session.
- At most 225 stations (`MAX_STATIONS`).

### Checks before generating

`selectGenerateReadiness(state)` lists what stops a network from being
generated. Its spacing checks come from `checkStationLayout` in
`core/planner/input.ts`, which the planner also runs on its input, so the
page and the planner always agree.

- At least 2 stations (`MIN_NETWORK_STATIONS`).
- Every coordinate valid. Stations with an invalid coordinate are left out of
  the checks below.
- No two stations at the same position.
- No two stations closer than 35 blocks in both X and Z
  (`MIN_STATION_SPACING`): their footprints would overlap.
- Every station has room for its track on at least one side: its 49-block spur
  and the 63-block junction at its end must stay clear of every other station.
  Straight ahead, that is 98 blocks from the station's centre to the next
  station's centre (`TRACK_ROOM`: half a station, the spur, and half a
  junction). Stations side by side can be closer; only a station blocked on
  all four sides fails. In tests, packed layouts below this distance, such as a
  3 × 3 grid, could not be planned without rule breaks.

## Network planner

`core/planner/` turns a list of station coordinates into a network plan: where
every module and piece of track goes, which subnet each station is in, and the
routing values. It works on an abstract model of the network, not on the
schematics, and is not shown in the UI yet.

### Model

- Track is straight north–south or east–west pieces between nodes.
- Each module is a square footprint around its node: station 35, junction 63,
  corner 13, Subnet Transition 11, and track 9 wide. Footprints must not
  overlap, and parallel track must keep one track width apart.
- Each station leaves through one side, on a 49-block spur.
- The network is a tree on one Y level, with no crossings.
- Over 15 stations, the stations are split into subnets of at most 15, joined
  by a mainnet. Each subnet hangs off the mainnet through one Subnet Transition
  on straight track.

### Steps (`planNetwork`)

1. Check the input (`input.ts`): between 2 and 225 stations, and the station
   checks above. Input that fails is refused with an empty plan.
2. Build a short tree: choose each station's spur, join the spur ends with a
   minimum spanning tree, lay each link as an L, and keep the shortest legal
   tree (`build.ts`).
3. Repair and shorten (`repair.ts`): remove a stretch of track and reconnect
   the two halves by the shortest legal path, or send a station's spur out
   another side. A change is kept only if it leaves fewer rule breaks, or the
   same number with less track. When no simple path exists, an obstacle-avoiding
   grid router is used (`router.ts`).
4. Over 15 stations, two strategies are tried and the better kept:
   - split the repaired tree into subnets and merge small ones (`subnets.ts`);
   - split the stations into rectangular groups, plan each group, then join
     the groups with the mainnet (`grouped.ts`).
5. Compute addresses and lectern values (`routing.ts`).

The time budget (`timeBudgetMs`, default 8 seconds) is checked between steps,
so results can vary slightly with machine speed.

### Result (`NetworkPlan`)

- `stations`: position, spur side and address of each input station.
- `subnets`: stations of each subnet in station-number order, and its transition.
- `nodes`, `edges`: the track as a graph, with each node's module kind and region.
- `junctions`: the lectern value of each arm.
- `issues`: rule breaks that could not be fixed. An empty list means the plan
  fits every size rule.

`traceBetween` simulates a cart on a plan and is used by the tests to check
that every station reaches every other.

### Routing values

These follow the Wave Bolt subtraction rules. Two points still need checking
in game:

- Carts keep to the right, so at a junction a cart meets the other arms in
  counter-clockwise order: the right turn first, then straight on, then the
  left turn. This is read from the schematics (a station launches carts on its
  right-hand lane, and the repeaters run with the carts) and matches the user
  guide's network diagram.
- One full lap of a subnet, or of the mainnet, must subtract exactly 16. The
  planner makes up any shortfall on one stop of the lap: a subnet's Subnet
  Transition, station 1 when there is no mainnet, or subnet 1's transition on
  the mainnet.
