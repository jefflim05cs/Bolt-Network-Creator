import { useMemo } from 'react';
import { selectGenerateReadiness, selectStationList, type Axis, type CoordinateError, type StationRow } from '../../app';
import { useApp, useAppState } from '../AppContext';
import { coordinateErrorMessage, generateProblemMessage } from '../messages';

/** The station list: one row per station with editable X and Z. */
export function StationListView() {
  const { commands } = useApp();
  const state = useAppState();
  const view = useMemo(() => selectStationList(state), [state]);
  const readiness = useMemo(() => selectGenerateReadiness(state), [state]);

  return (
    <section>
      <h1>Stations</h1>
      <p>
        {view.count} / {view.max} stations
      </p>

      {view.rows.length === 0 ? (
        <p>No stations yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Station</th>
              <th scope="col">X</th>
              <th scope="col">Z</th>
              <th scope="col">
                <span hidden>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <StationRowView
                key={row.id}
                row={row}
                limit={view.coordinateLimit}
                onChange={(axis, text) => commands.setStationCoordinate(row.id, axis, text)}
                onRemove={() => commands.removeStation(row.id)}
              />
            ))}
          </tbody>
        </table>
      )}

      <button type="button" onClick={commands.addStation} disabled={!view.canAdd}>
        Add station
      </button>
      {!view.canAdd && <p>The network is full ({view.max} stations).</p>}

      <button
        type="button"
        onClick={() => commands.showPage('network')}
        disabled={!readiness.canGenerate}
        aria-describedby={readiness.canGenerate ? undefined : 'generate-problems'}
      >
        Generate Network
      </button>
      {!readiness.canGenerate && (
        <ul id="generate-problems">
          {readiness.problems.map((problem, i) => (
            <li key={i}>{generateProblemMessage(problem)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface StationRowViewProps {
  row: StationRow;
  limit: number;
  onChange(axis: Axis, text: string): void;
  onRemove(): void;
}

function StationRowView({ row, limit, onChange, onRemove }: StationRowViewProps) {
  return (
    <tr>
      <th scope="row">{row.name}</th>
      <td>
        <CoordinateInput
          id={`station-${row.id}-x`}
          label={`${row.name} X`}
          value={row.xText}
          error={row.xError}
          limit={limit}
          onChange={(text) => onChange('x', text)}
        />
      </td>
      <td>
        <CoordinateInput
          id={`station-${row.id}-z`}
          label={`${row.name} Z`}
          value={row.zText}
          error={row.zError}
          limit={limit}
          onChange={(text) => onChange('z', text)}
        />
      </td>
      <td>
        <button type="button" onClick={onRemove} aria-label={`Remove ${row.name}`}>
          Remove
        </button>
      </td>
    </tr>
  );
}

interface CoordinateInputProps {
  id: string;
  label: string;
  value: string;
  error: CoordinateError | null;
  limit: number;
  onChange(text: string): void;
}

function CoordinateInput({ id, label, value, error, limit, onChange }: CoordinateInputProps) {
  const errorId = `${id}-error`;
  return (
    <>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && (
        <div id={errorId}>
          {coordinateErrorMessage(error, limit)}
        </div>
      )}
    </>
  );
}
