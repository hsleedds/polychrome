// 오로라 실시간 카메라 — data/aurora-cams.json 읽기 + 도시별 카메라 고르기 (순수 함수는 테스트에서 직접 사용)
// 원칙: 유튜브는 운영자 공식 스트림만, 연구용·상업 모음 사이트는 링크만. 이미지 핫링크 금지.

export const CAM_RADIUS_KM = 150;
const NOCOOKIE = "https://www.youtube-nocookie.com/embed/";

/** 두 점 사이 거리(km, 구면) */
export function distKm(aLat, aLon, bLat, bLon) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 카메라와 도시 사이 가장 가까운 거리 — 카메라 위치 + 선택 near[{lat,lon}] 기준점 중 최소 */
function camDist(cam, city) {
  const pts = [{ lat: cam.lat, lon: cam.lon }, ...(Array.isArray(cam.near) ? cam.near : [])];
  let d = Infinity;
  for (const p of pts) if (Number.isFinite(p?.lat) && Number.isFinite(p?.lon)) d = Math.min(d, distKm(city.lat, city.lon, p.lat, p.lon));
  return d;
}

/**
 * 도시에 맞는 카메라 — cities에 도시 id가 있거나 radius km 안. 가까운 순, 최대 max개.
 * @returns {{cam:object, km:number}[]}
 */
export function camsForCity(cams, city, { radiusKm = CAM_RADIUS_KM, max = 4 } = {}) {
  if (!Array.isArray(cams) || !city) return [];
  const out = [];
  for (const cam of cams) {
    if (!cam || typeof cam !== "object") continue;
    const km = camDist(cam, city);
    const direct = Array.isArray(cam.cities) && city.id != null && cam.cities.includes(city.id);
    if (direct || km <= radiusKm) out.push({ cam, km: Number.isFinite(km) ? km : 0 });
  }
  out.sort((a, b) => a.km - b.km);
  return out.slice(0, max);
}

/** 퍼가기(재생)해도 되는 유튜브 카메라인지 */
export function canEmbed(cam) {
  return !!cam && cam.type === "youtube" && cam.embedAllowed !== false && !!(cam.youtube?.channelId || cam.youtube?.videoId);
}

const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
/** 탭한 뒤 넣을 iframe 주소 (youtube-nocookie, 음소거 자동재생, iPhone 인라인 재생) */
export function embedUrl(cam) {
  if (!canEmbed(cam)) return null;
  const origin = typeof location !== "undefined" && /^https?:/.test(location.origin) ? `&enablejsapi=1&origin=${encodeURIComponent(location.origin)}` : "";
  const q = "autoplay=1&mute=1&playsinline=1&rel=0" + origin;
  const { channelId, videoId } = cam.youtube;
  if (channelId && ID_RE.test(channelId)) return `${NOCOOKIE}live_stream?channel=${encodeURIComponent(channelId)}&${q}`;
  if (videoId && ID_RE.test(videoId)) return `${NOCOOKIE}${encodeURIComponent(videoId)}?${q}`;
  return null;
}

/* ---------- 불러오기 (메모리 캐시, 실패는 조용히 빈 목록) ---------- */
let camsP = null;
export function loadAuroraCams() {
  if (!camsP) {
    camsP = (typeof fetch === "function" ? fetch("data/aurora-cams.json") : Promise.reject(new Error("no fetch")))
      .then((r) => { if (!r.ok) throw new Error("aurora-cams " + r.status); return r.json(); })
      .then((j) => (Array.isArray(j?.cams) ? j.cams : []))
      .catch((e) => { console.warn(e); camsP = null; return []; });
  }
  return camsP;
}
