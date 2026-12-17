export interface Category { id: string; name: string }

export interface Gear {
  id: string;
  name: string;
  category: string;
  pricePerDay: number;
  available: boolean;
  image: string;
  specs: Record<string, string>;
}

export interface GearQuery { q: string; categories: string[]; maxPrice: number | null; available: boolean }

export interface SelectionLine { gearId: string; quantity: number }

export interface Selection { id: string; name: string; lines: SelectionLine[] }
