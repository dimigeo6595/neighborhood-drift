/** 31775 → "0:31.775" (Trackmania style). */
export function formatTime(ms: number): string {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

/** Signed split diff: "-0.231" (faster) / "+1.024" (slower). */
export function formatDiff(ms: number): string {
  const sign = ms < 0 ? '-' : '+';
  const a = Math.abs(ms);
  const s = Math.floor(a / 1000);
  return `${sign}${s}.${String(a % 1000).padStart(3, '0')}`;
}

export const MEDAL_LABEL: Record<string, string> = {
  author: 'Author',
  gold: 'Χρυσό',
  silver: 'Ασημένιο',
  bronze: 'Χάλκινο',
  none: '—',
};
