/* 드론 화면 (#/shoot/drone) — SPEC 4.7 · 16 · 11(A 방식)
 * 1) 위치(내 도시·좌표 붙여넣기·내 촬영지) + 비행 고도  2) 공역 확인(PCDroneZones.check)
 * 3) 비행 날씨(Open-Meteo 시간별 값 그대로 + 출처, 「내 기준」 바람만 색칠)  4) 나라별 규정(data/drone/rules.json)
 * 5) 3D 드론 시점 → 해·달 맞추기(#/shoot/silhouette)의 드론 보기로.
 * 「비행 가능」·「비행하기 좋음」 같은 판정 문구는 쓰지 않는다. */
import { t, lang, cityName, dataLang } from "../i18n.js";
import { esc, header } from "./dom.js";
import { viaOm } from "../om-proxy.js";
import { icon } from "../icons.js";
import { localPlaces, remotePlaces, dedupePlaces, placeSources, usesOsm, SEARCH_DAILY_MAX } from "../place-search.js";
import { OSM_COPYRIGHT } from "../places-index.js";
import { parseMapLink } from "../map-link.js";
import { safeStorage } from "../state.js";
import { tfetch, cacheGet, cachePut } from "../data.js";
import { localNow } from "../core.js";
import { hourLabel, ymdOf, compassKey } from "../format.js";
import { parseLatLon } from "./silhouette.js";
import { mountRoadCard } from "./roadwx.js";
import DZ, { countryOf } from "../drone-zones.js";
import {
  ALT_MAX, ALT_DEFAULT, LIMIT_DEFAULT, LEVELS, clampAlt, clampLimit, omDroneUrl, shapeHourly,
  overLimit, rowOver, nearestLevel, fmt, visKm, orderCountries, guideSearchUrl, shapeGuide, foreignGuide,
} from "../drone-calc.js";

const KEY = "pc:drone:v1";
const SIL_KEY = "pc:silhouette:v1";
const SPOTS_KEY = "pc:silhouette:spots:v1", SPOTS_MAX = 30; // 해·달 맞추기와 같은 저장소 (기기에만)
const st = safeStorage(typeof localStorage !== "undefined" ? localStorage : null);
const readJson = (k, d) => { try { const v = JSON.parse(st.get(k) || "null"); return v ?? d; } catch { return d; } };
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const loadSpots = () => { const a = readJson(SPOTS_KEY, []); return Array.isArray(a) ? a.filter((x) => x && fin(x.lat) && fin(x.lon) && typeof x.name === "string").slice(0, SPOTS_MAX) : []; };
const r4 = (v) => Math.round(v * 1e4) / 1e4;

let rulesP = null, guidesP = null;
function loadGuides() {
  if (!guidesP) guidesP = fetch("data/drone/guides.json").then((r) => { if (!r.ok) throw new Error("guides " + r.status); return r.json(); }).catch((e) => { guidesP = null; throw e; });
  return guidesP;
}
/** 안내 시트 — 앱 대화상자 모양(배경 30%) 그대로, 길면 안에서 스크롤 */
function openSheet(title, html, closeLabel) {
  const wrap = document.createElement("div");
  wrap.className = "sheet-wrap";
  wrap.innerHTML = `<div class="sheet dr-guide" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="dr-guide-body">${html}</div><button type="button" class="sheet-btn cancel" data-close>${esc(closeLabel)}</button></div>`;
  const done = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") done(); };
  wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.closest("[data-close]")) done(); });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(wrap);
  wrap.querySelector("[data-close]")?.focus();
}
function loadRules() {
  if (!rulesP) rulesP = fetch("data/drone/rules.json").then((r) => { if (!r.ok) throw new Error("rules " + r.status); return r.json(); }).catch((e) => { rulesP = null; throw e; });
  return rulesP;
}
const wxMem = new Map();
async function loadWx(lat, lon, tz) {
  const k = `drone:${lat.toFixed(3)},${lon.toFixed(3)}`;
  const c = cacheGet(k, 30);
  if (c?.fresh) return { ...c.v, at: c.at };
  if (wxMem.has(k)) return wxMem.get(k);
  const p = (async () => {
    try {
      const r = await tfetch(viaOm(omDroneUrl(lat, lon, tz)), {}, 10000);
      if (r.ok) { const j = await r.json(); if (j?.hourly?.time) { const v = { hourly: j.hourly, tz: j.timezone || tz || "UTC" }; cachePut(k, v); return { ...v, at: Date.now() }; } }
    } catch { /* 자료 없음 */ }
    return c ? { ...c.v, at: c.at, stale: true } : null;
  })().finally(() => wxMem.delete(k));
  wxMem.set(k, p);
  return p;
}

export function renderDrone(root, ctx) {
  const saved = readJson(KEY, {}) || {};
  const cities = ctx.store.ordered();
  const first = cities[0];
  const P = {
    lat: fin(saved.lat) ? saved.lat : first?.lat ?? 37.5665,
    lon: fin(saved.lon) ? saved.lon : first?.lon ?? 126.978,
    name: typeof saved.name === "string" ? saved.name : (first ? cityName(first) : ""),
    cityId: typeof saved.cityId === "string" ? saved.cityId : first?.id || null,
    alt: saved.alt != null ? clampAlt(saved.alt) : ALT_DEFAULT,
    limit: saved.limit != null ? clampLimit(saved.limit) : LIMIT_DEFAULT,
  };
  const save = () => st.set(KEY, JSON.stringify(P));
  const curCity = () => cities.find((c) => c.id === P.cityId && Math.abs(c.lat - P.lat) < 1e-4 && Math.abs(c.lon - P.lon) < 1e-4) || null;
  const country = () => { const c = curCity(); return (c?.country || "").toUpperCase() || countryOf(P.lat, P.lon); };
  const near = (p) => Math.abs(p.lat - P.lat) < 1e-4 && Math.abs(p.lon - P.lon) < 1e-4;
  let spots = loadSpots();
  let seq = 0;

  root.innerHTML = header(t("shoot.drone"), { backLabel: t("back") }) + `<div class="pad dr">
    <section class="card dr-loc" aria-labelledby="dr-loc-h">
      <h3 class="card-h" id="dr-loc-h">${esc(t("dr.where"))}</h3>
      <label class="search-box dr-search">${icon("search", { cls: "sm" })}<input type="search" id="dr-q" autocomplete="off" enterkeyhint="search" placeholder="${esc(t("dr.searchPh"))}" aria-label="${esc(t("dr.searchLabel"))}"></label>
      <ul class="results dr-results" aria-live="polite" hidden></ul>
      <div class="dr-chips" role="group" aria-label="${esc(t("dr.cities"))}"></div>
      <div class="dr-chips dr-spots" role="group" aria-label="${esc(t("sil.mySpots"))}"></div>
      <div class="dr-row2">
        <label class="dr-fld"><span>${esc(t("sil.lat"))}</span><input id="dr-lat" type="number" inputmode="decimal" step="0.0001" min="-90" max="90"></label>
        <label class="dr-fld"><span>${esc(t("sil.lon"))}</span><input id="dr-lon" type="number" inputmode="decimal" step="0.0001" min="-180" max="180"></label>
      </div>
      <label class="dr-fld"><span>${esc(t("sil.paste"))}</span><input id="dr-paste" type="text" autocomplete="off" placeholder="37.5497, 127.0310"></label>
      <button type="button" class="chip-btn add dr-addspot">${esc(t("dr.saveSpot"))}</button>
      <label class="dr-fld dr-alt"><span>${esc(t("dr.alt"))} <b id="dr-alt-v"></b></span>
        <input id="dr-alt" type="range" min="0" max="${ALT_MAX}" step="5"></label>
      <p class="muted tiny dr-altnote"></p>
    </section>
    <section class="card dr-zone" aria-live="polite"></section>
    <section class="card dr-wx" aria-labelledby="dr-wx-h">
      <div class="dr-wx-head"><h3 class="card-h" id="dr-wx-h">${esc(t("dr.wx"))}</h3>
        <label class="dr-limit"><span>${esc(t("dr.myLimit"))}</span><input id="dr-limit" type="number" inputmode="decimal" min="1" max="40" step="0.5"><span>m/s</span></label></div>
      <p class="muted tiny">${esc(t("dr.limitNote"))}</p>
      <div class="dr-wx-body"></div>
    </section>
    <section class="card dr-road" hidden></section>
    <section class="card dr-rules" aria-labelledby="dr-rules-h">
      <h3 class="card-h" id="dr-rules-h">${esc(t("dr.rules"))}</h3>
      <div class="dr-rules-body"><div class="spin" aria-hidden="true"></div></div>
    </section>
    <section class="card dr-3d">
      <button type="button" class="btn dr-3d-btn">${esc(t("dr.view3d"))}</button>
      <p class="muted tiny">${esc(t("dr.view3dNote"))}</p>
    </section>
  </div>`;
  const $ = (s) => root.querySelector(s);

  function paintLoc() {
    $(".dr-chips").innerHTML = cities.map((c) => { const on = P.cityId === c.id && near(c);
      return `<button type="button" class="chip-btn${on ? " on" : ""}" data-city="${esc(c.id)}" aria-pressed="${on}">${esc(cityName(c))}</button>`; }).join("");
    $(".dr-spots").innerHTML = spots.map((p, i) => { const on = !curCity() && near(p);
      return `<button type="button" class="chip-btn${on ? " on" : ""}" data-spot="${i}" aria-pressed="${on}">★ ${esc(p.name)}</button>`; }).join("");
    $(".dr-spots").hidden = !spots.length;
    $("#dr-lat").value = P.lat; $("#dr-lon").value = P.lon;
    $(".dr-addspot").hidden = !!curCity() || spots.some(near);
    $("#dr-alt").value = P.alt; $("#dr-alt-v").textContent = `${P.alt} m`;
    $(".dr-altnote").textContent = country() === "KR" ? t("dr.altNoteKR") : t("dr.altNote");
    $("#dr-limit").value = P.limit;
  }

  /* 공역 판정 모듈(drone-zones.js)은 한국어 문장을 돌려줌 → 한국어가 아니면 영어로 바꿔 보여 줌(12-15 가상 시험: 영어 화면에 한국어 118단어) */
  const EN_LEVEL = { prohibited: "No-fly zone", restricted: "Restricted zone", control: "Control zone — flight approval needed", caution: "Conditions needing approval", none: "Not in a known no-fly or restricted zone", unknown: "Can't check — see the official guidance" };
  const EN_TXT = [
    [/^비행 승인과 항공촬영 허가는 별개입니다.*/, "Flight approval and aerial-photography permission are separate. To film you also need the Ministry of National Defense permit (apply on Drone One-stop)."],
    [/^국립공원·문화재.*/, "National parks and heritage sites have their own rules on top of airspace rules."],
    [/^야간 비행·가시권 밖 비행.*/, "Night flights and beyond-visual-line-of-sight flights need special approval. Never fly over crowds."],
    [/^임시 비행금지\(NOTAM\).*/, "Temporary restrictions (NOTAM) aren't included. Check Drone One-stop before you fly."],
    [/^정적 자료는 공항 관제권.*/, "Offline data covers only airport control zones, P-73 and P-518. Check Drone One-stop for nuclear-plant zones, R-areas and military airfields."],
    [/^P-73 형상은.*/, "The P-73 shape is from the 2022-11-17 AIP and may have changed."],
    [/^공역 서버에 연결하지 못해.*/, "Couldn't reach the airspace server, so offline data was used."],
    [/^공역 자료를 불러오지 못했습니다.*/, "Couldn't load airspace data."],
    [/^좌표가 올바르지 않습니다.*/, "Coordinates aren't valid."],
    [/^이 나라의 공역은 앱에서 판정하지 않습니다.*/, "The app doesn't check airspace in this country. See the official guidance and map."],
    [/^이 지역의 드론 규정 자료가 없습니다.*/, "No drone-rule data for this area. Check the national aviation authority."],
    [/^150 m 이상 비행은 승인 필요$/, "Flights above 150 m need approval"],
    [/^고도 제한 확인 필요$/, "Check the altitude limit"],
    [/^요청 고도 (\d+) m \(지표면 기준\)$/, "Requested altitude $1 m (above ground)"],
    [/^요청 고도 (\d+) m — .*/, "Requested altitude $1 m — check the national limit (e.g. 120 m / 400 ft)"],
    [/^드론 원스톱 민원서비스.*/, "Drone One-stop (Korea) — flight approval and airspace map"],
    [/^드론 원스톱 — 항공촬영.*/, "Drone One-stop — aerial photography permit (Ministry of Defense, separate from flight approval)"],
    [/^AIP Korea \(정적 자료 (.*)\)$/, "AIP Korea (offline data $1)"],
    [/^국토교통부 항공정보 \(VWorld\)$/, "MOLIT aeronautical data (VWorld)"],
    [/^공식 안내 링크$/, "Official guidance links"],
  ];
  const enTxt = (x) => { if (x == null || dataLang() === "ko") return x; for (const [re, en] of EN_TXT) if (re.test(x)) return String(x).replace(re, en); return x; };

  /* ---- 2. 공역 ---- */
  async function paintZone() {
    const my = seq, el = $(".dr-zone");
    el.innerHTML = `<h3 class="card-h">${esc(t("dr.zone"))}</h3><div class="spin" aria-hidden="true"></div>`;
    let r;
    try { r = await DZ.check(P.lat, P.lon, P.alt, { country: country() || undefined }); } catch (e) { console.warn(e); r = null; }
    if (my !== seq || !root.isConnected) return;
    if (!r) { el.innerHTML = `<h3 class="card-h">${esc(t("dr.zone"))}</h3><p class="muted">${esc(t("dr.noData"))}</p>`; return; }
    const lv = r.level || "unknown";
    const en = dataLang() !== "ko";
    const items = (r.items || []).map((it) => `<li><b>${esc(en ? it.name_en || enTxt(it.name) : it.name)}</b>${it.distKm != null ? ` <small>${esc(t("dr.distKm", { km: it.distKm }))}</small>` : ""}${it.note ? `<br><small>${esc(en ? it.note_en || enTxt(it.note) : it.note)}</small>` : ""}${it.source ? ` <a class="tiny" href="${esc(it.source)}" target="_blank" rel="noopener">${esc(t("dr.src"))}</a>` : ""}</li>`).join("");
    const notes = (r.notes || []).map((n) => `<li>${esc(enTxt(n))}</li>`).join("");
    const links = (r.links || []).map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(enTxt(l.label))} ↗</a></li>`).join("");
    const partial = r.coverage === "partial" ? `<p class="dr-partial">${esc(t("dr.partial"))}</p>` : "";
    const kr = r.country === "KR";
    el.innerHTML = `<h3 class="card-h">${esc(t("dr.zone"))}</h3>
      <div class="dr-banner dr-lv-${esc(lv)}" role="status"><b>${esc(en ? EN_LEVEL[lv] || r.label || "" : r.label || "")}</b>
        <small>${P.name ? `${esc(P.name)} · ` : ""}${esc(t("dr.zoneAt", { lat: P.lat.toFixed(4), lon: P.lon.toFixed(4), alt: P.alt }))}</small></div>
      ${partial}
      ${kr ? `<div class="dr-two"><button type="button" data-guide="approval"><b>${esc(t("dr.approval"))} ›</b><small>${esc(t("dr.approvalNote"))}</small></button><button type="button" data-guide="photo"><b>${esc(t("dr.photo"))} ›</b><small>${esc(t("dr.photoNote"))}</small></button></div>` : `<button type="button" class="btn dr-howto" data-cguide="${esc(r.country || "")}">${esc(t("dr.howtoCountry"))}</button>`}
      ${items ? `<ul class="dr-items">${items}</ul>` : ""}
      ${notes ? `<ul class="dr-notes tiny">${notes}</ul>` : ""}
      ${links ? `<ul class="dr-links">${links}</ul>` : ""}
      ${r.source ? `<p class="muted tiny">${esc(t("dr.zoneSrc", { src: enTxt(r.source) }))}</p>` : ""}`;
  }

  /* ---- 3. 날씨 ---- */
  let wx = null; // null = 불러오는 중, false = 자료 없음
  async function loadWeather() {
    const pos = `${P.lat},${P.lon}`, body = $(".dr-wx-body");
    body.innerHTML = `<div class="spin" aria-hidden="true"></div>`; wx = null;
    const v = await loadWx(P.lat, P.lon, curCity()?.tz);
    if (pos !== `${P.lat},${P.lon}` || !root.isConnected) return; // 그사이 위치가 바뀜
    wx = v || false; paintWx();
  }
  function paintWx() {
    const body = $(".dr-wx-body");
    if (wx === null) return; // 불러오는 중
    if (!wx) { body.innerHTML = `<p class="muted">${esc(t("dr.noData"))}</p><p class="muted tiny">${esc(t("dr.wxSrc"))}</p>`; return; }
    const rows = shapeHourly(wx.hourly, localNow(wx.tz));
    if (!rows.length) { body.innerHTML = `<p class="muted">${esc(t("dr.noData"))}</p>`; return; }
    const L = lang(), lim = P.limit, hi = nearestLevel(P.alt);
    const today = ymdOf(rows[0].time);
    const arrow = (d) => (fin(d) ? `<i class="dr-arr" style="transform:rotate(${Math.round(d + 180)}deg)" title="${esc(t("dir." + compassKey(d)))}" aria-label="${esc(t("dir." + compassKey(d)))}">↑</i>` : "");
    const wcell = (v, d, extra = "") => { const o = overLimit(v, lim); return `<td class="${o ? "dr-over" : ""}${extra}">${fmt(v, 1)}${o ? '<span class="dr-mark" aria-hidden="true">▲</span>' : ""}${arrow(d)}</td>`; };
    const head = `<tr><th scope="col" class="dr-t">${esc(t("dr.col.time"))}</th>
      <th scope="col"${hi === 10 ? ' class="dr-hi"' : ""}>${esc(t("dr.col.w10"))}</th><th scope="col">${esc(t("dr.col.gust"))}</th>
      ${LEVELS.slice(1).map((lv) => `<th scope="col"${hi === lv ? ' class="dr-hi"' : ""}>${esc(t("dr.col.wLv", { m: lv }))}</th>`).join("")}
      <th scope="col">${esc(t("dr.col.pp"))}</th><th scope="col">${esc(t("dr.col.pr"))}</th><th scope="col">${esc(t("dr.col.vis"))}</th>
      <th scope="col">${esc(t("dr.col.temp"))}</th><th scope="col">${esc(t("dr.col.low"))}</th></tr>`;
    const trs = rows.map((r) => {
      const d = ymdOf(r.time), day = d !== today;
      const o = rowOver(r, lim);
      return `<tr${o ? ' class="dr-row-over"' : ""}><th scope="row" class="dr-t">${day ? `<small>${esc(t("dr.tomorrowShort"))}</small> ` : ""}${esc(hourLabel(r.time, L, true))}</th>
        ${wcell(r.wind[10].speed, r.wind[10].dir)}${wcell(r.gust, null)}
        ${LEVELS.slice(1).map((lv) => wcell(r.wind[lv].speed, r.wind[lv].dir)).join("")}
        <td>${fmt(r.pp)}</td><td>${fmt(r.pr, 1)}</td><td>${visKm(r.vis)}</td><td>${fmt(r.temp)}</td><td>${fmt(r.lowCloud)}</td></tr>`;
    }).join("");
    const n = rows.filter((r) => rowOver(r, lim)).length;
    const at = wx.at ? new Date(wx.at) : null;
    body.innerHTML = `<p class="tiny dr-legend"><span class="dr-over dr-swatch">▲</span> ${esc(t("dr.overLegend", { v: lim, n }))}</p>
      <div class="dr-tbl-wrap" tabindex="0" role="region" aria-label="${esc(t("dr.wx"))}"><table class="dr-tbl"><thead>${head}</thead><tbody>${trs}</tbody></table></div>
      <p class="muted tiny">${esc(t("dr.units"))}</p>
      <p class="muted tiny">${esc(t("dr.wxSrc"))}${at ? " · " + esc(t("dr.fetched", { t: `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` })) : ""}${wx.stale ? " · " + esc(t("dr.stale")) : ""}</p>`;
  }

  /* ---- 허가·신고 안내 ---- */
  const GUIDE_ORDER = ["approval", "photo", "special", "pilot", "register", "place"];
  const guideRow = () => `<p class="tiny dr-gh">${esc(t("dr.howtoKR"))}</p><div class="dr-chips dr-guides">${GUIDE_ORDER.map((k) => `<button type="button" class="chip-btn dr-gbtn" data-guide="${k}">${esc(t("dr.g." + k))} ›</button>`).join("")}</div>`;
  const linkList = (links) => links.length ? `<ul class="dr-links">${links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a></li>`).join("")}</ul>` : "";
  const searchBtn = (q) => `<a class="btn dr-gsearch" href="${esc(guideSearchUrl(q, lang(), P.name))}" target="_blank" rel="noopener">${esc(t("dr.gSearch"))} ↗</a>`;
  async function showGuide(key) {
    let j; try { j = await loadGuides(); } catch { j = null; }
    const g = shapeGuide(j?.guides?.[key], lang());
    if (!g) return;
    const ul = (a) => a.length ? `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
    openSheet(g.title, `<h3>${esc(g.title)}</h3>
      <h4>${esc(t("dr.gWhen"))}</h4>${ul(g.when)}
      ${g.who ? `<h4>${esc(t("dr.gWho"))}</h4><p>${esc(g.who)}</p>` : ""}
      <h4>${esc(t("dr.gSteps"))}</h4>${g.steps.length ? `<ol>${g.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : ""}
      ${g.time ? `<h4>${esc(t("dr.gTime"))}</h4><p>${esc(g.time)}</p>` : ""}
      ${g.penalty ? `<p class="dr-gpen">${esc(g.penalty)}</p>` : ""}
      ${linkList(g.links)}${searchBtn(g.search)}
      <p class="muted tiny">${esc(t("dr.gNote", { d: j.checkedAt }))}</p>`, t("close"));
  }
  async function showCountry(cc) {
    let j; try { j = await loadRules(); } catch { j = null; }
    const g = foreignGuide(j?.countries?.[cc], lang());
    if (!g) { openSheet(t("dr.howtoCountry"), `<p>${esc(t("dr.gNone"))}</p>${searchBtn(`${cc} drone rules for visitors`)}`, t("close")); return; }
    openSheet(g.title, `<h3>${esc(g.title)}</h3>${g.who ? `<p class="muted">${esc(g.who)}</p>` : ""}
      <h4>${esc(t("dr.gSteps"))}</h4><ul>${g.steps.map((s) => `<li><span class="dr-topic">${esc(t("dr.topic." + s.topic))}</span> ${esc(s.text)} <a class="tiny" href="${esc(s.src)}" target="_blank" rel="noopener">${esc(t("dr.src"))}</a></li>`).join("")}</ul>
      ${linkList(g.links)}${searchBtn(g.search)}
      <p class="muted tiny">${esc(t("dr.gNote", { d: j.checkedAt }))}</p>`, t("close"));
  }

  /* ---- 4. 규정 ---- */
  async function paintRules() {
    const my = seq, body = $(".dr-rules-body");
    let j;
    try { j = await loadRules(); } catch { j = null; }
    if (my !== seq || !root.isConnected) return;
    if (!j?.countries) { body.innerHTML = `<p class="muted">${esc(t("dr.noData"))}</p>`; return; }
    const en = lang() !== "ko", cur = country();
    body.innerHTML = `<p class="muted tiny">${esc(t("dr.rulesNote"))}</p>` + orderCountries(cur).map((cc) => {
      const c = j.countries[cc]; if (!c) return "";
      const lis = c.bullets.map((b) => `<li><span class="dr-topic">${esc(t("dr.topic." + b.topic))}</span> ${esc(en ? b.en : b.ko)} <a class="tiny" href="${esc(b.src)}" target="_blank" rel="noopener">${esc(t("dr.src"))}</a></li>`).join("");
      const links = c.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(en ? l.label_en : l.label_ko)} ↗</a></li>`).join("");
      return `<details class="dr-country"${cc === cur ? " open" : ""}><summary><b>${esc(en ? c.name_en : c.name_ko)}</b>${cc === cur ? ` <span class="chip">${esc(t("dr.here"))}</span>` : ""}<small class="muted">${esc(c.authority || "")}</small></summary>
        ${cc === "KR" ? guideRow() : `<button type="button" class="chip-btn dr-gbtn" data-cguide="${esc(cc)}">${esc(t("dr.howtoBtn"))} ›</button>`}
        <ul class="dr-bullets">${lis}</ul><ul class="dr-links">${links}</ul>
        <p class="muted tiny">${esc(t("dr.checked", { d: j.checkedAt }))}</p></details>`;
    }).join("");
  }

  function refresh({ wxToo = true } = {}) {
    seq++; save(); paintLoc(); paintZone();
    if (wxToo) loadWeather(); else paintWx();
    if (wxToo) mountRoadCard($(".dr-road"), { lat: P.lat, lon: P.lon, name: P.name }, ctx); // HS 12-08 가는 길 도로 상태(깃발 roadwx)
    paintRules();
  }
  function setPos(lat, lon, name, cityId = null) {
    if (!fin(lat) || !fin(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    P.lat = r4(lat); P.lon = r4(lon); P.name = name || ""; P.cityId = cityId; refresh();
  }

  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || !root.contains(b)) return;
    if (b.dataset.guide) { showGuide(b.dataset.guide); return; }
    if (b.dataset.cguide != null) { showCountry(b.dataset.cguide); return; }
    if (b.dataset.place != null) { const r = found[+b.dataset.place]; if (r) { closeResults(); setPos(r.lat, r.lon, r.name, null); } return; }
    if (b.dataset.city) { const c = cities.find((x) => x.id === b.dataset.city); if (c) setPos(c.lat, c.lon, cityName(c), c.id); }
    else if (b.dataset.spot != null) { const p = spots[+b.dataset.spot]; if (p) setPos(p.lat, p.lon, p.name); }
    else if (b.classList.contains("dr-addspot")) {
      const raw = prompt(t("sil.spotName"), P.name || ""); if (raw == null) return;
      const name = raw.trim().slice(0, 30);
      spots = [{ name: name || `${P.lat.toFixed(4)}, ${P.lon.toFixed(4)}`, lat: P.lat, lon: P.lon, eye: 1.6, at: Date.now() }, ...loadSpots().filter((x) => !near(x))].slice(0, SPOTS_MAX);
      st.set(SPOTS_KEY, JSON.stringify(spots)); P.name = spots[0].name; save(); paintLoc();
    } else if (b.classList.contains("dr-3d-btn")) {
      const sp = readJson(SIL_KEY, {}) || {};
      st.set(SIL_KEY, JSON.stringify({ ...sp, lat: P.lat, lon: P.lon }));
      ctx.go("#/shoot/silhouette");
    }
  });
  const onCoord = () => { const la = parseFloat($("#dr-lat").value), lo = parseFloat($("#dr-lon").value); if (fin(la) && fin(lo)) setPos(la, lo, ""); };
  $("#dr-lat").addEventListener("change", onCoord);
  $("#dr-lon").addEventListener("change", onCoord);
  $("#dr-paste").addEventListener("change", (e) => {
    const p = parseLatLon(e.target.value);
    if (!p) { e.target.setCustomValidity(t("sil.pasteBad")); e.target.reportValidity(); return; }
    e.target.setCustomValidity(""); e.target.value = ""; setPos(p.lat, p.lon, "");
  });
  const alt = $("#dr-alt");
  alt.addEventListener("input", () => { $("#dr-alt-v").textContent = `${clampAlt(alt.value)} m`; });
  alt.addEventListener("change", () => { P.alt = clampAlt(alt.value); save(); seq++; paintLoc(); paintZone(); paintWx(); });
  $("#dr-limit").addEventListener("change", (e) => { P.limit = clampLimit(e.target.value); save(); e.target.value = P.limit; paintWx(); });

  /* ---- 장소 검색 ---- */
  let found = [], qseq = 0, qtm = 0;
  const q = $("#dr-q"), ul = $(".dr-results");
  const closeResults = () => { found = []; ul.innerHTML = ""; ul.hidden = true; q.value = ""; };
  const drawResults = (list, loading) => {
    found = list;
    ul.hidden = !q.value.trim();
    ul.innerHTML = list.map((r, i) => `<li><button type="button" class="result" data-place="${i}"><span class="r-n">${esc(r.name)}</span><span class="r-s muted">${esc(r.sub || "")}</span></button></li>`).join("")
      + (loading ? `<li class="muted"><span class="spin sm" aria-hidden="true"></span> ${esc(t("search.searching"))}</li>` : "")
      + (!loading && !list.length && q.value.trim() ? `<li class="muted">${esc(t("search.none"))}</li>` : "")
      + (!loading && placeSources(list) ? `<li class="muted tiny">${esc(t("dr.searchSrc", { src: placeSources(list) }))}</li>` : "")
      // ODbL 표시 의무: OSM 결과가 보일 때 작은 글씨로
      + (usesOsm(list) ? `<li class="muted tiny"><a href="${OSM_COPYRIGHT}" target="_blank" rel="noopener">${esc(t("pl.osmAttr"))}</a></li>` : "");
  };
  q.addEventListener("input", () => {
    const v = q.value.trim(), my = ++qseq, L = lang();
    clearTimeout(qtm);
    // 지도 링크(카카오·네이버·구글·애플)를 붙여 넣으면 그 자리 하나만 — 서버 없이 주소에서 좌표를 읽음
    const link = /[:/.]/.test(v) ? parseMapLink(v) : null;
    if (link) {
      if (link.short || link.unsupported) { drawResults([], false); ul.innerHTML = `<li class="muted">${esc(t(link.short ? "pl.shortLink" : "pl.linkNoCoord"))}</li>`; return; }
      drawResults([{ id: "link", name: link.name || t("pl.linkPlace"), sub: `${link.lat.toFixed(5)}, ${link.lon.toFixed(5)}`, lat: link.lat, lon: link.lon, src: "link" }], false);
      return;
    }
    const local = localPlaces(v, L);
    if (v.length < 2) { drawResults(local, false); return; }
    drawResults(local, true);
    qtm = setTimeout(async () => {
      const ref = fin(P.lat) && fin(P.lon) ? { lat: P.lat, lon: P.lon } : null;
      const { list: remote, limited } = await remotePlaces(v, L, { unlimited: !!ctx.store.get().admin, ref, local, label: (g) => t("pl.k." + g) });
      if (my !== qseq || !root.isConnected) return;
      drawResults(dedupePlaces([...local, ...remote]).slice(0, 12), false);
      if (limited) ul.insertAdjacentHTML("beforeend", `<li class="muted">${esc(t("dr.searchLimit", { n: SEARCH_DAILY_MAX }))}</li>`);
    }, 450); // 입력이 멈춘 뒤 한 번만 (색인 조각은 한 번 받으면 기기에 보관)
  });
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); q.blur(); } });

  refresh();
}
