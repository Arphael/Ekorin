// Minimal extractor for `git archive --format=tar` output (ustar + pax path headers). Kept in-process:
// a `tar` binary on Windows may be GNU tar (reads "C:" as a remote host) or bsdtar, depending on PATH.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

const str = (b: Buffer, from: number, len: number) => b.subarray(from, from + len).toString('utf8').replace(/\0.*$/s, '');

export function extractTar(tar: Buffer, dest: string): string[] {
  const root = resolve(dest);
  const written: string[] = [];
  let paxPath: string | null = null;
  for (let off = 0; off + 512 <= tar.length;) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const size = parseInt(str(h, 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const body = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;

    if (type === 'x') { // per-entry pax header: "<len> key=value\n" records
      for (const rec of body.toString('utf8').split('\n')) {
        const m = rec.match(/^\d+ path=(.*)$/);
        if (m) paxPath = m[1];
      }
      continue;
    }
    if (type === 'g') continue; // global pax header (git stores the commit id here)

    const prefix = str(h, 345, 155);
    const name = paxPath ?? (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100));
    paxPath = null;
    const target = resolve(join(root, name));
    if (target !== root && !target.startsWith(root + sep)) throw new Error(`tar entry outside the destination: ${name}`);
    if (type === '5') mkdirSync(target, { recursive: true });
    else if (type === '0' || type === '7') {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body);
      written.push(name);
    }
    // Symlinks (2) and other types are skipped: the extraction only needs regular files.
  }
  return written;
}
