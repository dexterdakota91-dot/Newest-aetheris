import { StateCreator } from 'zustand';
import { AppState } from '../useStore';
import { researchService, SearchResponse } from '../../services/researchService';

export interface MarketSlice {
  trends: string[];
  lastSearchResults: SearchResponse | null;
  isResearching: boolean;
  fetchTrends: () => Promise<void>;
  performResearch: (query: string) => Promise<void>;
}

export const createMarketSlice: StateCreator<AppState, [], [], MarketSlice> = (set) => ({
  trends: [],
  lastSearchResults: null,
  isResearching: false,

  fetchTrends: async () => {
    try {
      const trends = await researchService.getTrendingTopics();
      set({ trends });
    } catch (error) {
      console.error('Failed to fetch trends:', error);
    }
  },

  performResearch: async (query: string) => {
    set({ isResearching: true });
    try {
      const results = await researchService.search(query);
      set({ lastSearchResults: results, isResearching: false });
    } catch (error) {
      console.error('Research failed:', error);
      set({ isResearching: false });
    }
  }
});
