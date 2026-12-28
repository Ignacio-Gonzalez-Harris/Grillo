/** How the live Meeting page writes times and clocks. */
const SECOND_MS = 1000;
const MINUTE_SECONDS = 60;
const HOUR_SECONDS = 3600;

const pad = (value: number) => String(value).padStart(2, '0');

/** A clock that counts: "08:15", and "1:02:03" past an hour. */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / SECOND_MS));
  const hours = Math.floor(seconds / HOUR_SECONDS);
  const rest = `${pad(Math.floor(seconds / MINUTE_SECONDS) % MINUTE_SECONDS)}:${pad(seconds % MINUTE_SECONDS)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

function moment(iso: string | null): Date | null {
  const at = iso === null ? null : new Date(iso);
  return at === null || Number.isNaN(at.getTime()) ? null : at;
}

/** "10:15", the laptop's time of an ISO moment; empty when there is none. */
export function minutesOf(iso: string | null): string {
  const at = moment(iso);
  return at === null ? '' : `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** "10:15:04", the laptop's time of an ISO moment to the second; empty when there is none. */
export function secondsOf(iso: string | null): string {
  const at = moment(iso);
  return at === null ? '' : `${minutesOf(iso)}:${pad(at.getSeconds())}`;
}

/** The milliseconds from an ISO moment to `now`; 0 when there is none. */
export function msSince(iso: string | null, now: Date): number {
  const at = moment(iso);
  return at === null ? 0 : Math.max(0, now.getTime() - at.getTime());
}
