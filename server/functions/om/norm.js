// om 프록시의 순수 로직 (Deno·Node 공용). 테스트: test/om-proxy.test.mjs
// Open-Meteo 주소를 받아 ① 허용된 주소인지 ② 캐시 키(좌표를 0.05° ≈ 5 km 칸으로 맞춤, 파라미터 정렬, apikey 제거)
// ③ 실제로 부를 주소(상용 키가 있으면 customer- 도메인 + apikey) ④ 캐시 시간(분)을 돌려준다.
export const CELL = 0.05;
const ALLOW = {
  "api.open-meteo.com": { "/v1/forecast": 30 },
  "air-quality-api.open-meteo.com": { "/v1/air-quality": 60 },
  "geocoding-api.open-meteo.com": { "/v1/search": 1440 },
};
const roundCell = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return (Math.round(n / CELL) * CELL).toFixed(2);
};
const roundList = (s) => {
  const parts = String(s).split(",").map(roundCell);
  return parts.some((p) => p == null) ? null : parts.join(",");
};

/** @returns {{key:string, upstream:string, ttlMin:number}|null} */
export function normalize(raw, apikey = "") {
  let u;
  try { u = new URL(String(raw)); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^customer-/, "");
  const ttlMin = ALLOW[host]?.[u.pathname];
  if (!ttlMin) return null;
  const p = new URLSearchParams(u.search);
  p.delete("apikey");
  for (const k of ["latitude", "longitude"]) {
    if (!p.has(k)) continue;
    const r = roundList(p.get(k));
    if (r == null) return null;
    p.set(k, r);
  }
  const entries = [...p.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
  const q = new URLSearchParams(entries).toString();
  if (q.length > 4000) return null;
  const key = `om:${host}${u.pathname}?${q}`;
  const up = new URLSearchParams(entries);
  if (apikey) up.set("apikey", apikey);
  const upstream = `https://${apikey ? "customer-" : ""}${host}${u.pathname}?${up.toString()}`;
  return { key, upstream, ttlMin };
}
