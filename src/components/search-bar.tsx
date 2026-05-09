'use client';
import { useState } from 'react';

interface SearchBarProps {
  onSearch: (query: string) => void;
  isSearching: boolean;
  placeholder?: string;
}

export function SearchBar({ onSearch, isSearching, placeholder }: SearchBarProps) {
  const [query, setQuery] = useState('');
  function handleSubmit(e: React.FormEvent) { e.preventDefault(); if (query.trim()) onSearch(query.trim()); }
  return (
    <form onSubmit={handleSubmit} className="flex gap-2">
      <div className="relative flex-1">
        <svg className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-text-muted" fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
        </svg>
        <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder ?? 'Search your knowledge base...'} className="block w-full rounded-lg border border-border bg-surface py-2.5 pl-10 pr-4 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500" />
      </div>
      <button type="submit" disabled={isSearching || !query.trim()} className="rounded-lg bg-brain-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-brain-500 disabled:opacity-50 transition-colors">
        {isSearching ? 'Searching...' : 'Search'}
      </button>
    </form>
  );
}
