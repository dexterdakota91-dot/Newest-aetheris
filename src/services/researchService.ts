export interface SearchResult {
  title: string;
  link: string;
  snippet: string;
}

export interface SearchResponse {
  organic: SearchResult[];
  knowledgeGraph?: {
    title: string;
    type: string;
    description: string;
  };
}

export const researchService = {
  search: async (query: string): Promise<SearchResponse> => {
    const response = await fetch('/api/research/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query })
    });
    
    if (!response.ok) throw new Error('Search failed');
    return response.json();
  },

  getTrendingTopics: async (): Promise<string[]> => {
    const response = await fetch('/api/market/trending');
    if (!response.ok) throw new Error('Failed to fetch trending topics');
    const data = await response.json();
    return data.trends;
  }
};
