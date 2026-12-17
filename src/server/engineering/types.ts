import type { Traceway } from '../service';
import type { CaseBook } from '../cases';
import type { Team } from '../team';
import type { ProjectLibrary } from '../library';
import type { EngineeringHost } from './host';
import type { ChangeTurn, EngineeringSettings, Fields, ProjectTarget, Report } from '../../shared/engineering';
export interface JobContext {
  service: Traceway;
  host?: EngineeringHost;
  book: CaseBook;
  team: Team;
  library: ProjectLibrary;
  project: string;
  root: string;
  directory: string;
  dir: string;
  target?: ProjectTarget;
  fields: Fields;
  settings: EngineeringSettings;
  turn?: ChangeTurn;
  report: Report;
  signal: AbortSignal;
  progress: (note: string) => void;
  file: (name: string, label: string, data?: string | Buffer) => Promise<string>;
}
export function rowsToText(r: Report) {
  return [
    r.title,
    r.metrics?.map((m) => m.label + ' ' + m.value).join(' · '),
    r.text,
    r.table?.headers.join(' | '),
    ...(r.table?.rows.slice(0, 40).map((row) => row.join(' | ')) || []),
    ...(r.options || []).map((v) => v.label + ' · ' + v.status + '\n' + v.summary),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 18000);
}
