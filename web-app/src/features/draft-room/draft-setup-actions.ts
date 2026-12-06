import * as React from 'react';

/** App-level dialogs the setup checklist can open. Absent actions fall back to written instructions. */
export interface DraftSetupActions {
  readonly openLeagueSetup?: () => void;
  readonly openDraftConnection?: () => void;
  /** Opens the mock draft's start (or settings) dialog on the draft board. */
  readonly openMockStart?: () => void;
}

export const DraftSetupActionsContext = React.createContext<DraftSetupActions>({});

export function useDraftSetupActions(): DraftSetupActions {
  return React.useContext(DraftSetupActionsContext);
}
