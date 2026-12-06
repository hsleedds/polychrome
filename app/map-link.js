/* 지도 링크 붙여넣기 → 좌표·이름 (HS 12-07, 이쪽이에요 앱 방식). 서버 없음·0원, 순수 함수.
 * 카카오맵 · 네이버 지도 · 구글 지도 · 애플 지도 · geo: 주소. 공유 문구 전체를 붙여 넣어도 그 안의 주소를 찾는다.
 * 짧은 링크(naver.me · kko.to · maps.app.goo.gl · goo.gl/maps · maps.apple/p)는 좌표가 주소에 없고
 * 브라우저에서 따라갈 수 없으므로(CORS) { short: true } → 화면이 「전체 링크를 붙여 주세요」 안내.
 * 반환: { lat, lon, name, provider } | { short: true, provider } | { unsupported: true, provider } | null */

const okLL = (la, lo) => Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0);
const num = (s) => (s == null || s === "" ? NaN : Number(String(s).trim()));
function pair(s, lonFirst = false) {
  const m = String(s || "").replace(/\+/g, " ").match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const a = num(m[1]), b = num(m[2]);
  const [la, lo] = lonFirst ? [b, a] : [a, b];
  return okLL(la, lo) ? { lat: la, lon: lo } : null;
}
const dec = (s) => { try { return decodeURIComponent(String(s).replace(/\+/g, " ")); } catch { return String(s); } };
const clean = (s) => { const v = dec(s || "").trim(); return v && !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(v) ? v : ""; };
/** 웹 메르카토르(EPSG:3857, 미터) → 위도·경도 — 네이버 옛 링크 c=x,y */
export function mercToLL(x, y) {
  const R = 6378137;
  return { lat: (Math.atan(Math.exp(y / R)) * 2 - Math.PI / 2) * 180 / Math.PI, lon: (x / R) * 180 / Math.PI };
}

const SHORT = [
  [/^(https?:\/\/)?naver\.me\//i, "naver"],
  [/^(https?:\/\/)?kko\.(to|kakao\.com)\//i, "kakao"],
  [/^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps)\//i, "google"],
  [/^(https?:\/\/)?maps\.apple\/p\//i, "apple"],
];

/** 공유 문구에서 첫 주소(https…, geo:, kakaomap:) 꺼내기 + 링크가 아닌 첫 줄(이름 후보) */
export function extractLink(text) {
  const s = String(text || "");
  const m = s.match(/(https?:\/\/[^\s<>"']+|geo:[^\s<>"']+|kakaomap:\/\/[^\s<>"']+|(?:naver\.me|kko\.to|maps\.app\.goo\.gl)\/[^\s<>"']+)/i);
  if (!m) return null;
  const hint = s.split(/\n/).map((l) => l.trim()).find((l) => l && !l.includes(m[1]) && !/^\[.*\]$/.test(l) && !/^https?:/i.test(l)) || "";
  let url = m[1].replace(/[,.;]+$/, "");
  while (url.endsWith(")") && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) url = url.slice(0, -1); // 문장 괄호만 떼기
  return { url, hint: hint.length <= 60 ? hint : "" };
}

export function parseMapLink(text) {
  const ex = extractLink(text);
  if (!ex) return null;
  const raw = ex.url;
  for (const [re, provider] of SHORT) if (re.test(raw)) return { short: true, provider };
  const withName = (r, name, provider) => (r ? { ...r, name: name || ex.hint || "", provider } : null);

  // geo:37.5,127.0?q=37.5,127.0(이름)
  if (/^geo:/i.test(raw)) {
    const q = raw.match(/[?&]q=([^&]+)/i);
    const qn = q ? dec(q[1]).match(/\(([^)]+)\)/) : null;
    return withName(pair(raw.slice(4)) || (q && pair(dec(q[1]))), qn ? qn[1] : "", "geo");
  }
  // kakaomap://look?p=37.5,127.0
  if (/^kakaomap:/i.test(raw)) {
    const p = raw.match(/[?&]p=([^&]+)/i);
    return p ? withName(pair(dec(p[1])), "", "kakao") : { unsupported: true, provider: "kakao" };
  }
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase(), sp = u.searchParams, path = dec(u.pathname);

  /* 카카오맵: /link/map/이름,위도,경도 · /link/to/… · /link/roadview/… · ?q=… (urlX/urlY 는 카카오 고유 좌표라 안내) */
  if (/(^|\.)map\.kakao\.com$|(^|\.)kakaomap\.com$/.test(host)) {
    const m = path.match(/\/link\/(?:map|to|from|roadview|search)\/(.+)$/);
    if (m) {
      const parts = m[1].split(",");
      if (parts.length >= 3) { const r = pair(parts.slice(-2).join(",")); if (r) return withName(r, parts.slice(0, -2).join(","), "kakao"); }
      const r = pair(m[1]); if (r) return withName(r, "", "kakao");
    }
    if (sp.get("lat") && sp.get("lng")) return withName(pair(sp.get("lat") + "," + sp.get("lng")), sp.get("name") || "", "kakao");
    return { unsupported: true, provider: "kakao" };
  }
  if (/(^|\.)place\.map\.kakao\.com$/.test(host)) return { unsupported: true, provider: "kakao" };

  /* 네이버 지도: ?lat=&lng= · v5 ?c=경도,위도,줌 · 옛 ?c=메르카토르x,y,줌 · 장소 이름은 title/name */
  if (/(^|\.)map\.naver\.com$/.test(host)) {
    const name = sp.get("title") || sp.get("name") || "";
    if (sp.get("lat") && (sp.get("lng") || sp.get("lon"))) return withName(pair(sp.get("lat") + "," + (sp.get("lng") || sp.get("lon"))), name, "naver");
    const c = sp.get("c");
    if (c) {
      const [a, b] = c.split(",").map(Number);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        if (Math.abs(a) <= 180 && Math.abs(b) <= 90 && !(a < 30 && b === 0)) { const r = pair(b + "," + a); if (r) return withName(r, name, "naver"); }
        if (Math.abs(a) > 1e6 && Math.abs(b) > 1e6) { const r = mercToLL(a, b); if (okLL(r.lat, r.lon)) return withName({ lat: +r.lat.toFixed(6), lon: +r.lon.toFixed(6) }, name, "naver"); }
      }
    }
    return { unsupported: true, provider: "naver" };
  }

  /* 구글 지도: 장소 정확 좌표 !3d위도!4d경도 > @위도,경도,줌 > ?q= / ?query= / ll= · 이름은 /place/이름/ */
  if (/(^|\.)google\.[a-z.]+$/.test(host) && (/^\/maps/.test(path) || /^maps\./.test(host))) {
    const pm = path.match(/\/place\/([^/]+)/);
    const name = pm ? clean(pm[1]) : clean(sp.get("q") || sp.get("query") || "");
    const d = raw.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    const at = raw.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    const sm = path.match(/\/(?:search|dir)\/(-?\d+(?:\.\d+)?)[, ]+\s*(-?\d+(?:\.\d+)?)/);
    const r = (d && pair(d[1] + "," + d[2])) || pair(sp.get("q")) || pair(sp.get("query")) || pair(sp.get("ll")) || pair(sp.get("center"))
      || (sm && pair(sm[1] + "," + sm[2])) || (at && pair(at[1] + "," + at[2]));
    return r ? withName(r, name, "google") : { unsupported: true, provider: "google" };
  }

  /* 애플 지도: ?ll= · ?coordinate= · ?sll= · 이름은 q/name */
  if (/(^|\.)maps\.apple\.com$/.test(host)) {
    const name = clean(sp.get("name") || sp.get("q") || "");
    const r = pair(sp.get("ll")) || pair(sp.get("coordinate")) || pair(sp.get("sll")) || pair(sp.get("q"));
    return r ? withName(r, name, "apple") : { unsupported: true, provider: "apple" };
  }
  return null;
}
