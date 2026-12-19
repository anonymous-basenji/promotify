// Tracks when each team was last opened, in localStorage (per user, per device).
// Temporary: move to the backend if this should follow users across devices.

const KEY_PREFIX = 'promotify:teamLastAccessed:';

type AccessMap = Record<string, number>;

function read(userId: string): AccessMap {
  if (typeof window === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY_PREFIX + userId) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as AccessMap) : {};
  } catch {
    return {};
  }
}

export function getTeamAccessTimes(userId: string): AccessMap {
  return read(userId);
}

export function recordTeamAccess(userId: string, teamId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const map = read(userId);
    map[teamId] = Date.now();
    localStorage.setItem(KEY_PREFIX + userId, JSON.stringify(map));
  } catch {
    // Storage full or blocked: sorting just falls back to default order.
  }
}

// Most recently accessed first; never-opened teams keep their original relative order at the end.
export function sortTeamsByRecentAccess<T extends { team_id: string }>(
  teams: T[],
  times: AccessMap
): T[] {
  return [...teams].sort((a, b) => (times[b.team_id] ?? 0) - (times[a.team_id] ?? 0));
}
