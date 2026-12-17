import type { FlowSelection, FlowSpec } from '../shared/flow';
import type { Actor, ActivityState } from '../shared/conversation';
import type { ProfileChoice } from '../shared/engineering';
export type FlowEditorProps = {
  flow: FlowSpec;
  onChange?: (next: FlowSpec) => void;
  actors?: Actor[];
  models: ProfileChoice[];
  selections?: FlowSelection[];
  runState?: ActivityState;
  compact?: boolean;
};
