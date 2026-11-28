const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

export function formatTime(epochMs: number): string {
  return timeFormat.format(new Date(epochMs));
}

export function formatRemaining(epochMs: number, now: number): string {
  const minutes = Math.round((epochMs - now) / 60_000);
  if (minutes <= 0) return 'expired';
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min left` : `${hours} h left`;
}
