import { create } from 'zustand';

/**
 * UI-only state (filters, toggles, open panels). Server data lives in
 * TanStack Query, never here.
 */
interface UiState {
  onlyStripeReadyCreators: boolean;
  toggleOnlyStripeReadyCreators: () => void;
}

export const useUiStore = create<UiState>()((set) => ({
  onlyStripeReadyCreators: false,
  toggleOnlyStripeReadyCreators: () =>
    set((s) => ({ onlyStripeReadyCreators: !s.onlyStripeReadyCreators })),
}));
