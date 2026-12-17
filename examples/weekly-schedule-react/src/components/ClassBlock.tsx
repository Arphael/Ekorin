import type { Slot } from '../conflicts';

interface Props { code: string; slot: Slot; clash: boolean; top: number; height: number; lane: number; lanes: number }

export function ClassBlock({ code, slot, clash, top, height, lane, lanes }: Props) {
  return (
    <div className={`block${clash ? ' clash' : ''}`} style={{ top: `${top}%`, height: `${height}%`, left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
      data-testid={`block-${code}-${slot.day}`} data-clash={clash || undefined}>
      <span className="block-code">{code}</span>
      <span className="block-time">{slot.start}-{slot.end}</span>
      {clash && <span className="block-flag">Clash</span>}
    </div>
  );
}
