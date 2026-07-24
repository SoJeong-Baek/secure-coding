// Admin-issued suspensions are tracked via users.suspended_until (epoch ms).
// Permanent bans reuse the same column with a sentinel far-future value so the
// rest of the app only ever needs one comparison ("is suspended_until in the
// future?") instead of a separate is-permanent flag.
const PERMANENT_SUSPENSION = Number.MAX_SAFE_INTEGER;

const SUSPENSION_DURATIONS = {
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  '180d': 180 * 24 * 60 * 60 * 1000,
  permanent: null
};

const SUSPENSION_LABELS = {
  '3d': '3일 정지',
  '7d': '7일 정지',
  '30d': '30일(한달) 정지',
  '180d': '180일(6개월) 정지',
  permanent: '영구 정지'
};

function isValidDuration(key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(SUSPENSION_DURATIONS, key);
}

function computeSuspendedUntil(durationKey, now = Date.now()) {
  if (durationKey === 'permanent') return PERMANENT_SUSPENSION;
  return now + SUSPENSION_DURATIONS[durationKey];
}

function isCurrentlySuspended(user, now = Date.now()) {
  return typeof user.suspended_until === 'number' && user.suspended_until > now;
}

function isPermanentlySuspended(user) {
  return user.suspended_until === PERMANENT_SUSPENSION;
}

function suspensionMessage(user) {
  if (isPermanentlySuspended(user)) return '관리자에 의해 영구 정지된 계정입니다.';
  const until = new Date(user.suspended_until).toISOString().slice(0, 16).replace('T', ' ');
  return `관리자에 의해 계정이 정지되었습니다. (해제 예정: ${until} UTC)`;
}

function formatRemaining(ms) {
  const totalMinutes = Math.max(0, Math.round(ms / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  if (days > 0) return `${days}일 ${hours}시간 남음`;
  if (hours > 0) return `${hours}시간 ${totalMinutes % 60}분 남음`;
  return `${totalMinutes % 60}분 남음`;
}

// Human-readable summary for admin screens: null if not currently suspended,
// otherwise something like "정지 중 · 2일 5시간 남음 (해제 예정: 2026-07-25 15:29 UTC)"
// or "영구 정지" for a permanent ban.
function describeSuspension(user, now = Date.now()) {
  if (!isCurrentlySuspended(user, now)) return null;
  if (isPermanentlySuspended(user)) return '영구 정지';
  const until = new Date(user.suspended_until).toISOString().slice(0, 16).replace('T', ' ');
  return `정지 중 · ${formatRemaining(user.suspended_until - now)} (해제 예정: ${until} UTC)`;
}

module.exports = {
  PERMANENT_SUSPENSION,
  SUSPENSION_DURATIONS,
  SUSPENSION_LABELS,
  isValidDuration,
  computeSuspendedUntil,
  isCurrentlySuspended,
  isPermanentlySuspended,
  suspensionMessage,
  describeSuspension
};
