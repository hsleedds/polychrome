/* 출사 기능 이용권 (HS 12-06)
 * - 처음 쓰는 날부터 7일: 모든 출사 기능 무료 (로그인 없이, 이 기기 기준)
 * - 회원 가입하면 가입 시점부터 다시 7일 무료 (계정당 한 번)
 * - 그 뒤 로그인 안 한 사람: 기능마다 광고 1번 → 그 기능만, 본 시점부터 24시간
 * - 로그인한 사람: 광고 1번 → 모든 출사 기능 24시간 (계정에 저장 → 다른 기기에서도)
 * - 화산·지진은 안전 정보라 항상 무료
 * 순수 함수(상태 → 판정)와 저장(localStorage)만. 광고 화면은 ui/adgate.js. 계정 동기화는 로그인 붙일 때(서버 표 access_pass). */

export const DAY_MS = 24 * 3600e3;
export const TRIAL_MS = 7 * DAY_MS;
export const PASS_MS = DAY_MS;
export const GATED = ["forecast", "line", "silhouette", "aurora", "drone"];
export const FREE = ["quake"];
const KEY = "pc:access:v1";

export function emptyState(now) { return { v: 1, firstSeen: now, memberSince: null, unlocks: {}, allUntil: 0 }; }

export function sanitizeAccess(raw, now) {
  const s = emptyState(now);
  if (!raw || typeof raw !== "object") return s;
  if (Number.isFinite(raw.firstSeen) && raw.firstSeen <= now) s.firstSeen = raw.firstSeen;
  if (Number.isFinite(raw.memberSince) && raw.memberSince <= now) s.memberSince = raw.memberSince;
  if (Number.isFinite(raw.allUntil)) s.allUntil = raw.allUntil;
  if (raw.unlocks && typeof raw.unlocks === "object") for (const f of GATED) if (Number.isFinite(raw.unlocks[f])) s.unlocks[f] = raw.unlocks[f];
  return s;
}

/** 판정: {ok, why: free|trial|memberTrial|pass|locked|admin, until} */
export function checkAccess(st, feature, now, { member = false, admin = false } = {}) {
  if (!GATED.includes(feature)) return { ok: true, why: "free", until: null };
  if (admin) return { ok: true, why: "admin", until: null };
  const trialEnd = st.firstSeen + TRIAL_MS;
  if (now < trialEnd) return { ok: true, why: "trial", until: trialEnd };
  if (member && st.memberSince != null && now < st.memberSince + TRIAL_MS) return { ok: true, why: "memberTrial", until: st.memberSince + TRIAL_MS };
  const until = member ? st.allUntil : st.unlocks[feature] || 0;
  if (now < until) return { ok: true, why: "pass", until };
  return { ok: false, why: "locked", until: null };
}

/** 광고를 다 봤을 때 */
export function grantPass(st, feature, now, { member = false } = {}) {
  const until = now + PASS_MS;
  if (member) return { ...st, allUntil: until };
  return { ...st, unlocks: { ...st.unlocks, [feature]: until } };
}

/** 가입했을 때 (계정당 한 번 — 이미 있으면 그대로) */
export function markMember(st, now) { return st.memberSince != null ? st : { ...st, memberSince: now }; }

/** 남은 시간 → {d, h} (올림 시간) */
export function remain(until, now) {
  const h = Math.max(0, Math.ceil((until - now) / 3600e3));
  return { d: Math.floor(h / 24), h: h % 24, totalH: h };
}

/* ---- 저장 ---- */
export function loadAccess(now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { /* */ }
  const s = sanitizeAccess(raw, now);
  if (!raw) saveAccess(s);
  return s;
}
export function saveAccess(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장 못 하면 이번 화면에서만 */ } }
