/* 장소 검색 — 드론 화면 「어디서 날리나요」 등에서 씀.
 * 순서: ① 앱 안 한국 시·군·구 목록(즉시) ② Open-Meteo 지오코딩(도시·마을) ③ 장소(POI) 검색 제공자.
 * 장소 제공자: 개발용 = OpenStreetMap Nominatim(1초 1회 이내 정책 → 입력이 멈춘 뒤 한 번만, 결과 캐시).
 * 출시 전 Kakao 로컬 검색(키 필요)으로 바꿀 자리 = PROVIDERS.poi. 지도 타일과 같은 원칙(SPEC 13). */
import { searchRegions } from "./data/regions-kr.js";
import { geocode, tfetch } from "./data.js";

const poiMem = new Map();

/** Nominatim jsonv2 결과 → 공통 모양 (순수 함수, 테스트용) */
export function shapeNominatim(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map((x) => {
    const lat = parseFloat(x.lat), lon = parseFloat(x.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const parts = String(x.display_name || "").split(",").map((s) => s.trim()).filter(Boolean);
    const name = x.name || parts[0] || "";
    const sub = parts.filter((p) => p !== name && !/^\d{5}$/.test(p)).slice(0, 3).join(", ");
    const cc = String(x.address?.country_code || "").toUpperCase();
    return { id: "n-" + (x.osm_type || "") + (x.osm_id || `${lat},${lon}`), name, sub, lat, lon, country: cc, kind: "poi" };
  }).filter((x) => x && x.name);
}

/** 같은 자리(약 300 m 안)·같은 이름은 하나만 남김 — 앞쪽 우선 */
export function dedupePlaces(list) {
  const out = [];
  for (const p of list) {
    if (out.some((o) => Math.abs(o.lat - p.lat) < 0.003 && Math.abs(o.lon - p.lon) < 0.003)) continue;
    if (out.some((o) => o.name === p.name && Math.abs(o.lat - p.lat) < 0.05 && Math.abs(o.lon - p.lon) < 0.05)) continue;
    out.push(p);
  }
  return out;
}

const PROVIDERS = {
  async poi(q, lang) {
    const k = lang + ":" + q;
    if (poiMem.has(k)) return poiMem.get(k);
    const u = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&addressdetails=1&limit=8&accept-language=${lang === "ko" ? "ko,en" : lang + ",en"}`;
    let v = [];
    try { const r = await tfetch(u, { headers: { Accept: "application/json" } }, 9000); if (r.ok) v = shapeNominatim(await r.json()); } catch { /* 없음 */ }
    poiMem.set(k, v);
    return v;
  },
};

/** 즉시 결과(한국 시·군·구) */
export function localPlaces(q, lang) {
  return searchRegions(q, 6).map((r) => ({ id: r.id, name: lang !== "ko" ? r.name_en : r.name_ko, sub: lang !== "ko" ? "Korea" : "대한민국", lat: r.lat, lon: r.lon, country: "KR", tz: r.tz, kind: "region" }));
}

/** 원격 결과(도시 + 장소) */
export async function remotePlaces(q, lang) {
  const [g, p] = await Promise.all([
    geocode(q, lang).catch(() => []),
    PROVIDERS.poi(q, lang).catch(() => []),
  ]);
  const cities = g.map((x) => ({ id: x.id, name: lang !== "ko" ? x.name_en : x.name_ko, sub: lang !== "ko" ? x.sub_en : x.sub_ko, lat: x.lat, lon: x.lon, country: x.country, tz: x.tz, kind: "city" }));
  return [...p, ...cities];
}

export const PLACE_SOURCE = "OpenStreetMap Nominatim · Open-Meteo Geocoding";
