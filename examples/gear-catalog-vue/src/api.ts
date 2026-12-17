// Every network call of the app lives here (doc 01 §0.3): fetch to relative /api paths.
import type { Category, Gear, GearQuery, Selection, SelectionLine } from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${path} failed: ${res.status}`);
  return res.json() as Promise<T>;
}

export function getCategories(): Promise<Category[]> {
  return request('/api/categories');
}

export function searchGear(query: GearQuery): Promise<Gear[]> {
  const params = new URLSearchParams();
  if (query.q.trim()) params.set('q', query.q.trim());
  if (query.categories.length) params.set('category', query.categories.join(','));
  if (query.maxPrice !== null) params.set('maxPrice', String(query.maxPrice));
  if (query.available) params.set('available', 'true');
  const qs = params.toString();
  return request(`/api/gear${qs ? `?${qs}` : ''}`);
}

export function getGear(id: string): Promise<Gear> {
  return request(`/api/gear/${encodeURIComponent(id)}`);
}

export function saveSelection(name: string, lines: SelectionLine[]): Promise<{ id: string }> {
  return request('/api/selections', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, lines }),
  });
}

export function getSelection(id: string): Promise<Selection> {
  return request(`/api/selections/${encodeURIComponent(id)}`);
}
