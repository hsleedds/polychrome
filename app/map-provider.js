/* 지도 공급자 인터페이스 (촬영 라인 등 지도 화면 공용). SPEC 5: 국내 카카오, 해외 MapTiler — 키가 생기면 교체.
 *
 *   const m = await pickMapProvider({lat, lon});      // 공급자 고르기(아직 키가 없어 Leaflet+OSM)
 *   await m.init(container, {lat, lon, zoom})          // 실패하면 reject → 호출 쪽이 svgDiagramProvider 로 대체
 *   m.onTap(({lat, lon}) => …)
 *   m.drawPolyline(id, [{lat,lon}…], style) · m.drawBand(id, [{lat,lon}…], style) · m.drawMarker(id, {lat,lon}, {label, kind})
 *   m.clear(id?) · m.setView({lat, lon, zoom}) · m.fitPoints([{lat,lon}…]) · m.destroy()
 *   style: {kind: "line" | "band" | "tick" …} — 색은 CSS 클래스(sl-mk-*, sl-pl-*)·아래 STYLE 표로.
 *   m.attribution: 화면에 따로 적을 출처 문자열(지도 안에도 표시됨)
 *
 * 계산(sky-core)은 지도와 무관 — 공급자는 그리기·탭만 맡는다. */

const LEAFLET_VER = "1.9.4";
// leafletjs.com 설치 안내의 jsDelivr 고정 주소 + SRI (2026-12 확인)
const LEAFLET_CSS = { href: `https://cdn.jsdelivr.net/npm/leaflet@${LEAFLET_VER}/dist/leaflet.css`, integrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" };
const LEAFLET_JS = { src: `https://cdn.jsdelivr.net/npm/leaflet@${LEAFLET_VER}/dist/leaflet.js`, integrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" };
const OSM_ATTR = "© OpenStreetMap contributors";

const STYLE = {
  band: { color: "#f5a524", weight: 1, opacity: 0.9, fillColor: "#f5a524", fillOpacity: 0.35 },
  "band-moon": { color: "#8fa6e6", weight: 1, opacity: 0.9, fillColor: "#c9d5f5", fillOpacity: 0.45 },
  line: { color: "#d03b3b", weight: 2.5, opacity: 0.95 },
  "line-moon": { color: "#2a50b8", weight: 2.5, opacity: 0.95 },
  ray: { color: "#55627f", weight: 1.5, opacity: 0.7, dashArray: "4 6" },
};

/* ---------- 공급자 고르기 ---------- */
const inKorea = (lat, lon) => lat > 33 && lat < 38.9 && lon > 124.5 && lon < 131.2;
/** 키가 생기면 kakao(국내)·maptiler(해외)를 먼저 시도. 지금은 둘 다 「키 필요」라 Leaflet+OSM */
export function pickMapProvider({ lat, lon } = {}) {
  const preferred = inKorea(lat, lon) ? kakaoProvider : maptilerProvider;
  try { return preferred(); } catch { return leafletOsmProvider(); }
}

/** 카카오 지도 (국내) — 키 준비 전 자리표시. 키가 생기면 이 인터페이스대로 구현 */
export function kakaoProvider() { throw new Error("key needed: Kakao Maps JavaScript key"); }
/** MapTiler (해외) — 키 준비 전 자리표시 */
export function maptilerProvider() { throw new Error("key needed: MapTiler API key"); }

/* ---------- Leaflet 불러오기 (처음 한 번, 실패하면 다음에 다시) ---------- */
let leafletP = null;
function loadLeaflet(timeoutMs = 9000) {
  if (globalThis.L && globalThis.L.map) return Promise.resolve(globalThis.L);
  if (leafletP) return leafletP;
  leafletP = new Promise((resolve, reject) => {
    if (!document.querySelector("link[data-sl-leaflet]")) {
      const l = document.createElement("link");
      l.rel = "stylesheet"; l.href = LEAFLET_CSS.href; l.integrity = LEAFLET_CSS.integrity; l.crossOrigin = "anonymous"; l.dataset.slLeaflet = "1";
      document.head.appendChild(l);
    }
    const s = document.createElement("script");
    s.src = LEAFLET_JS.src; s.integrity = LEAFLET_JS.integrity; s.crossOrigin = "anonymous"; s.async = true;
    const tm = setTimeout(() => { s.remove(); reject(new Error("leaflet timeout")); }, timeoutMs);
    s.onload = () => { clearTimeout(tm); globalThis.L && globalThis.L.map ? resolve(globalThis.L) : reject(new Error("leaflet missing")); };
    s.onerror = () => { clearTimeout(tm); s.remove(); reject(new Error("leaflet load failed")); };
    document.head.appendChild(s);
  }).catch((e) => { leafletP = null; throw e; });
  return leafletP;
}

/* ---------- Leaflet + OpenStreetMap 표준 타일 ----------
 * 주의: OSM 표준 타일(tile.openstreetmap.org)은 「가벼운 사용」만 허용하는 정책(https://operations.osmfoundation.org/policies/tiles/)
 * — 많은 사용자·대량 요청·오프라인 저장 금지, 출처 표시 필수. 시험·개발용으로만 쓰고,
 * 서비스(배포)에서는 키가 준비되는 대로 국내 Kakao / 해외 MapTiler 공급자로 바꿔야 한다. */
export function leafletOsmProvider() {
  let L = null, map = null, tapCb = null;
  const layers = new Map();
  const ll = (p) => [p.lat, p.lon];
  const put = (id, layer) => { remove(id); layers.set(id, layer.addTo(map)); };
  const remove = (id) => { const x = layers.get(id); if (x) { x.remove(); layers.delete(id); } };
  return {
    name: "leaflet-osm",
    attribution: OSM_ATTR,
    async init(container, { lat, lon, zoom = 13 }) {
      L = await loadLeaflet();
      map = L.map(container, { zoomControl: true, attributionControl: true }).setView([lat, lon], zoom);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      }).addTo(map);
      map.on("click", (e) => tapCb && tapCb({ lat: e.latlng.lat, lon: ((e.latlng.lng + 540) % 360) - 180 }));
      // 화면 크기가 늦게 정해지는 경우(모바일 주소창) 대비
      setTimeout(() => map && map.invalidateSize(), 200);
    },
    onTap(cb) { tapCb = cb; },
    drawPolyline(id, pts, style = {}) { put(id, L.polyline(pts.map(ll), { ...(STYLE[style.kind] || STYLE.line), interactive: false })); },
    drawBand(id, pts, style = {}) { put(id, L.polygon(pts.map(ll), { ...(STYLE[style.kind] || STYLE.band), interactive: false })); },
    drawMarker(id, p, { label = "", kind = "pt" } = {}) {
      const html = `<span class="sl-mk sl-mk-${kind}"><i></i>${label ? `<b>${escHtml(label)}</b>` : ""}</span>`;
      put(id, L.marker(ll(p), { icon: L.divIcon({ className: "sl-mk-wrap", html, iconSize: [0, 0] }), interactive: false, keyboard: false }));
    },
    clear(id) { if (id) remove(id); else { for (const k of [...layers.keys()]) remove(k); } },
    setView({ lat, lon, zoom }) { map && map.setView([lat, lon], zoom ?? map.getZoom()); },
    fitPoints(pts) { if (map && pts.length) map.fitBounds(L.latLngBounds(pts.map(ll)), { padding: [28, 28], maxZoom: 16 }); },
    destroy() { try { map && map.remove(); } catch { /* */ } map = null; layers.clear(); },
  };
}

/* ---------- 지도 없이: 대상 중심 방위·거리 그림 (SVG) ----------
 * CDN·키가 없거나 오프라인일 때. 같은 인터페이스로 그려서 화면 코드는 공급자를 몰라도 된다.
 * 대상(center)을 가운데 두고 동서·남북 km 평면 근사(수십 km 안에서는 충분). 북쪽이 위. */
export function svgDiagramProvider() {
  const NS = "http://www.w3.org/2000/svg", S = 400;
  let svg = null, gItems = null, gGrid = null, center = { lat: 0, lon: 0 }, kmPerPx = 0.05, tapCb = null;
  const items = new Map();
  let labels = []; // 이미 그린 이름 위치 (겹치면 눈금 이름 생략)
  const toXY = (p) => {
    const kx = 111.32 * Math.cos(center.lat * Math.PI / 180), ky = 110.57;
    const dl = ((p.lon - center.lon + 540) % 360) - 180;
    return [S / 2 + dl * kx / kmPerPx, S / 2 - (p.lat - center.lat) * ky / kmPerPx];
  };
  const fromXY = (x, y) => {
    const kx = 111.32 * Math.cos(center.lat * Math.PI / 180), ky = 110.57;
    return { lat: center.lat - (y - S / 2) * kmPerPx / ky, lon: center.lon + (x - S / 2) * kmPerPx / kx };
  };
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };
  const f1 = (v) => Math.round(v * 10) / 10;
  const redrawAll = () => { drawGrid(); labels = []; if (gItems) gItems.innerHTML = ""; for (const [id, it] of items) paint(id, it); };
  function drawGrid() {
    if (!gGrid) return;
    gGrid.innerHTML = "";
    // 거리 원: 화면 반지름에 맞는 깔끔한 km
    const rKm = (S / 2 - 10) * kmPerPx, nice = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
    const step = nice.find((n) => rKm / n <= 4) || 100;
    for (let k = step; k <= rKm + 1e-9; k += step) {
      gGrid.appendChild(el("circle", { cx: S / 2, cy: S / 2, r: f1(k / kmPerPx), class: "sl-dg-ring" }));
      // 거리 원 이름은 남서 대각선 쪽에 (N·선 표시와 겹치지 않게)
      const q = k / kmPerPx * Math.SQRT1_2;
      const t = el("text", { x: f1(S / 2 - q - 2), y: f1(S / 2 + q + 12), "text-anchor": "end", class: "sl-dg-rl" }); t.textContent = `${k} km`; gGrid.appendChild(t);
    }
    gGrid.appendChild(el("line", { x1: S / 2, y1: 6, x2: S / 2, y2: S - 6, class: "sl-dg-axis" }));
    gGrid.appendChild(el("line", { x1: 6, y1: S / 2, x2: S - 6, y2: S / 2, class: "sl-dg-axis" }));
    for (const [lab, x, y] of [["N", S / 2, 18], ["E", S - 14, S / 2 + 5], ["S", S / 2, S - 8], ["W", 14, S / 2 + 5]]) {
      const t = el("text", { x, y, "text-anchor": "middle", class: "sl-dg-nsew" }); t.textContent = lab; gGrid.appendChild(t);
    }
  }
  function paint(id, it) {
    const old = gItems.querySelector(`[data-id="${CSS.escape(id)}"]`); if (old) old.remove();
    let node;
    if (it.type === "line" || it.type === "band") {
      const pts = it.pts.map(toXY).map(([x, y]) => `${f1(x)},${f1(y)}`).join(" ");
      node = el(it.type === "band" ? "polygon" : "polyline", { points: pts, class: `sl-dg-${it.style.kind || it.type}` });
    } else {
      const [x, y] = toXY(it.p);
      node = el("g", { transform: `translate(${f1(x)} ${f1(y)})`, class: `sl-dg-mk sl-dg-mk-${it.opt.kind || "pt"}` });
      node.appendChild(el("circle", { r: it.opt.kind === "tick" ? 2.5 : 6 }));
      const tick = it.opt.kind === "tick", subjK = it.opt.kind === "subj";
      const lx = x + 9, ly = y + (tick || subjK ? 14 : -8);
      // 눈금 이름은 다른 이름·대상과 가까우면 생략 (대상 근처 0.5·1 km 가 몰릴 때)
      const clash = tick && (Math.hypot(x - S / 2, y - S / 2) < 26 || labels.some(([a, b]) => Math.abs(a - lx) < 40 && Math.abs(b - ly) < 14));
      if (it.opt.label && !clash) {
        const right = x > S * 0.78; // 오른쪽 끝이면 이름을 왼쪽으로 (잘리지 않게)
        const t = el("text", { x: f1(right ? -9 : lx - x), y: f1(ly - y), "text-anchor": right ? "end" : "start" }); t.textContent = it.opt.label; node.appendChild(t);
        labels.push([lx, ly]);
      }
    }
    node.dataset.id = id;
    // 띠는 맨 아래, 표시는 맨 위
    if (it.type === "band") gItems.prepend(node); else gItems.appendChild(node);
  }
  return {
    name: "diagram",
    attribution: "",
    async init(container, { lat, lon }) {
      center = { lat, lon };
      svg = el("svg", { viewBox: `0 0 ${S} ${S}`, class: "sl-dg", role: "img" });
      gGrid = el("g", {}); gItems = el("g", {});
      svg.append(gGrid, gItems);
      container.replaceChildren(svg);
      svg.addEventListener("click", (e) => {
        if (!tapCb) return;
        const r = svg.getBoundingClientRect();
        tapCb(fromXY((e.clientX - r.left) * S / r.width, (e.clientY - r.top) * S / r.height));
      });
      drawGrid();
    },
    onTap(cb) { tapCb = cb; },
    drawPolyline(id, pts, style = {}) { const it = { type: "line", pts, style }; items.set(id, it); paint(id, it); },
    drawBand(id, pts, style = {}) { const it = { type: "band", pts, style }; items.set(id, it); paint(id, it); },
    drawMarker(id, p, opt = {}) { const it = { type: "mk", p, opt }; items.set(id, it); paint(id, it); },
    clear(id) {
      if (id) { items.delete(id); gItems?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.remove(); }
      else { items.clear(); labels = []; if (gItems) gItems.innerHTML = ""; }
    },
    setView({ lat, lon }) { center = { lat, lon }; redrawAll(); },
    /** 대상(center) 기준으로 모든 점이 들어오게 축척만 바꾼다 (가운데는 늘 대상) */
    fitPoints(pts) {
      let m = 0.3;
      const kx = 111.32 * Math.cos(center.lat * Math.PI / 180), ky = 110.57;
      for (const p of pts) m = Math.max(m, Math.abs((((p.lon - center.lon + 540) % 360) - 180) * kx), Math.abs((p.lat - center.lat) * ky));
      kmPerPx = m * 1.12 / (S / 2 - 12);
      redrawAll();
    },
    destroy() { svg?.remove(); svg = null; items.clear(); },
  };
}

function escHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
