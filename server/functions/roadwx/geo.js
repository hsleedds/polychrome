// ⚠ 복사본 — 원본: server/functions/_shared/geo.js (고친 뒤 node tools/sync-shared.mjs)
// 공용 거리·경로 계산 (Deno·Node 공용, 의존성 없음). 원본 — 함수 폴더의 geo.js 는 복사본(node tools/sync-shared.mjs).
// 쓰는 곳: roadwx(CCTV 도로날씨 가까운 지점·가는 길), obsnow(가까운 ASOS 관측소)

const R = 6371.0088; // 지구 평균 반지름(km)
const rad = (d) => (d * Math.PI) / 180;
const fin = (v) => typeof v === "number" && Number.isFinite(v);

/** 두 점 사이 거리(km, 대원거리) */
export function distKm(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** "37.55" 같은 문자열·숫자 → 숫자(위도 -90~90 / 경도 -180~180 밖이면 NaN) */
export function parseLat(v) { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) && Math.abs(n) <= 90 ? n : NaN; }
export function parseLon(v) { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) && Math.abs(n) <= 180 ? n : NaN; }
/** "37.55,127.00" → {lat, lon} | null */
export function parsePair(s) {
  const m = String(s ?? "").split(",");
  if (m.length !== 2) return null;
  const lat = parseLat(m[0].trim()), lon = parseLon(m[1].trim());
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

/** 서버 쪽에서도 한 번 더 0.05°(약 5 km) 칸으로 — 앱이 이미 뭉개서 보내지만, 캐시 키·안전을 위해 같은 식(app/privacy.js) */
export const CELL = 0.05;
export function cell(v) { const r = +(Math.round(Number(v) / CELL) * CELL).toFixed(2); return Object.is(r, -0) ? 0 : r; }

/** 목록에서 반경 안 가까운 순 max개. 각 항목 = {...원래, dist_km} */
export function nearest(list, lat, lon, { radiusKm = Infinity, max = 5 } = {}) {
  const out = [];
  for (const p of list || []) {
    if (!p || !fin(p.lat) || !fin(p.lon)) continue;
    const d = distKm(lat, lon, p.lat, p.lon);
    if (d <= radiusKm) out.push({ ...p, dist_km: Math.round(d * 10) / 10 });
  }
  out.sort((a, b) => a.dist_km - b.dist_km);
  return out.slice(0, max);
}

/** 점 p가 선분 a→b 에서 얼마나 떨어졌는지(km)와 선분 위 위치(0=출발 ~ 1=도착).
 *  짧은 거리(수백 km)라 출발점 기준 평면(등장방형)으로 근사 — 「가는 길 근처」 판단에는 충분. */
export function segmentOffset(p, a, b) {
  const k = Math.cos(rad((a.lat + b.lat) / 2));
  const ax = 0, ay = 0;
  const bx = (b.lon - a.lon) * k, by = b.lat - a.lat;
  const px = (p.lon - a.lon) * k, py = p.lat - a.lat;
  const L2 = bx * bx + by * by;
  let t = L2 > 0 ? ((px - ax) * bx + (py - ay) * by) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * bx, cy = ay + t * by;
  // 평면 좌표(도) → km: 위도 1° ≈ 111.195 km
  const off = Math.hypot(px - cx, py - cy) * (Math.PI / 180) * R;
  return { off_km: off, t };
}

/** 선분 a→b 에서 bufferKm 안의 지점, 출발→도착 순서. 각 항목 = {...원래, off_km, along_km} */
export function alongSegment(list, a, b, { bufferKm = 3, max = 30 } = {}) {
  const total = distKm(a.lat, a.lon, b.lat, b.lon);
  const out = [];
  for (const p of list || []) {
    if (!p || !fin(p.lat) || !fin(p.lon)) continue;
    const { off_km, t } = segmentOffset(p, a, b);
    if (off_km <= bufferKm) out.push({ ...p, off_km: Math.round(off_km * 10) / 10, along_km: Math.round(t * total * 10) / 10 });
  }
  out.sort((x, y) => x.along_km - y.along_km);
  if (out.length <= max) return out;
  // 너무 많으면 길 전체에 고르게 남김(앞쪽만 남지 않도록)
  const step = out.length / max, picked = [];
  for (let i = 0; i < max; i++) picked.push(out[Math.floor(i * step)]);
  return picked;
}
