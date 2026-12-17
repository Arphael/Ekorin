// Approval by content hash (doc 04 §6). Separate from simulator.ts, which also runs in the browser.
import { createHash } from 'node:crypto';
import type { Contract, Seed } from './simulator.ts';

type Rec = Record<string, unknown>;

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Rec)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/** SHA-256 over the contract (without approval fields) and the seed. */
export function contractHash(c: Contract, seed: Seed): string {
  const { approved: _a, approvedHash: _h, ...rest } = c;
  return createHash('sha256').update(canonical({ contract: rest, seed })).digest('hex');
}

export const isApproved = (c: Contract, seed: Seed) => c.approved && c.approvedHash === contractHash(c, seed);
