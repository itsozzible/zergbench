// Keep context identity stable when Fast Refresh reloads the control module.
import { createContext, useContext } from 'react';
import type { StageControl } from './control';

export const StageContext = createContext<StageControl | null>(null);

export function useStage(): StageControl {
  const control = useContext(StageContext);
  if (!control) throw new Error('useStage outside StageContext');
  return control;
}
