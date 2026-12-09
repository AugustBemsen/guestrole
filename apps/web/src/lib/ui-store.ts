import { create } from 'zustand';

/**
 * UI-only state (filters, toggles, open panels). Server data lives in
 * TanStack Query, never here.
 */
interface UiState {
  showInactiveCreators: boolean;
  toggleShowInactiveCreators: () => void;
}

export const useUiStore = create<UiState>()((set) => ({
  showInactiveCreators: false,
  toggleShowInactiveCreators: () => set((s) => ({ showInactiveCreators: !s.showInactiveCreators })),
}));
