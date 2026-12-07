/* 출사 예보 (SPEC 4.1) — SPEC 11 A 방식: 판정·점수 없이 기관 예보 값 + 천문 계산을 출처와 함께.
 * 계산은 app/shootcast-calc.js, 예보는 data.getWeather(SPEC 12 출처 설정 반영), 미세먼지는 data.getAir. */
import { t, cityName, lang } from "../i18n.js";
import { esc, header } from "./dom.js";
import { icon } from "../icons.js";
import { S, airGrade } from "../core.js";
import { getWeather, peekWeather, getAir } from "../data.js";
import { clockAt, dayLabel, monthDay, temp, wind, dist, pct, dateToLocal } from "../format.js";
import { milkyWayCard, mistCard, rainbowCard, visibilityCard, glowCard, meteorCard, shootDays } from "../shootcast-calc.js";
import { MODELS } from "../sources.js";
import { asPublishedNote } from "./weather.js";
import { mountRoadCard } from "./roadwx.js";

let pickCity = null, pickDay = 0; // 화면을 다시 열어도 고른 값 유지 (세션 동안)

const hh = (key) => (key ? String(key).slice(11, 16) : "–");
const deg = (v) => (v == null || isNaN(v) ? "–" : Math.round(v) + "°");
const num = (v) => (v == null || isNaN(v) ? "–" : String(Math.round(v * 10) / 10));
const nd = () => `<span class="muted">${esc(t("sf.noData"))}</span>`;
/** 출처 키 → 표시 이름 */
function srcLabel(k, res) {
  if (!k) return "";
  if (k === "kma_ultra") return t("sf.src.kma_ultra") + (res?.kmaUltraBase ? " " + t("sf.src.base", { time: res.kmaUltraBase }) : "");
  if (k === "kma_vilage") return t("sf.src.kma_vilage") + (res?.kmaBase ? " " + t("sf.src.base", { time: res.kmaBase }) : "");
  if (k === "kma_mid") return t("sf.src.kma_mid") + (res?.kmaMidBase ? " " + t("sf.src.base", { time: res.kmaMidBase }) : "");
  if (k === "om" || k === "met") return t("srcName." + k);
  if (MODELS[k]) return t("sf.src.model", { m: t("sf.model." + k) });
  return k;
}
function srcLine(keys, res, { astro = false, extra = [] } = {}) {
  const names = [...new Set((keys || []).filter(Boolean).map((k) => srcLabel(k, res)))];
  const parts = [...names, ...extra, ...(astro ? [t("sf.astro")] : [])];
  return `<p class="sf-src muted tiny">${esc(t("sf.srcLine", { list: parts.length ? parts.join(" · ") : t("sf.noData") }))}</p>`;
}
const tbl = (cols, rows) => `<div class="sf-tw"><table class="sf-tbl"><thead><tr>${cols.map((c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
const tr = (cells, cls = "") => `<tr${cls ? ` class="${cls}"` : ""}>${cells.map((c, k) => (k === 0 ? `<th scope="row">${c}</th>` : `<td>${c}</td>`)).join("")}</tr>`;
const kv = (k, v) => `<div class="sf-kv"><span>${esc(k)}</span><b>${v}</b></div>`;
const card = (ic, title, body, cls = "") => `<section class="card sf-card${cls ? " " + cls : ""}"><h3 class="card-h">${icon(ic, { cls: "sm" })} ${esc(title)}</h3>${body}</section>`;
const range = (a, b, tz) => (a && b ? `${esc(clockAt(a, tz))}–${esc(clockAt(b, tz))}` : "–");

/* ---------- 카드 ---------- */
function mwHTML(sky, c, ymd, H, base, res) {
  const r = milkyWayCard(sky, c, ymd, H, base);
  const out = [];
  if (r.win) {
    out.push(kv(t("sf.mw.window"), range(r.win.start, r.win.end, c.tz)));
    if (r.win.moonless) out.push(kv(t("sf.mw.moonless"), range(r.win.moonless.start, r.win.moonless.end, c.tz)));
    else out.push(kv(t("sf.mw.moonless"), esc(t("sf.mw.moonUp"))));
  } else {
    out.push(`<p class="sf-note">${esc(t("sf.mw.none"))}${r.nextDate ? `<br><b>${esc(t("sf.mw.next", { date: monthDay(r.nextDate, lang()) }))}</b>` : ""}</p>`);
  }
  out.push(kv(t("sf.mw.dark"), r.dark ? `${range(r.dark.start, r.dark.end, c.tz)} <small class="muted">${esc(t("sf.hours", { n: Math.round(r.darkHours * 10) / 10 }))}</small>` : esc(t("sf.mw.noDark"))));
  if (r.moon) out.push(kv(t("sf.mw.moonAt", { time: clockAt(r.moon.at, c.tz) }), esc(t("sf.moon", { phase: r.moon.phaseKey ? t(r.moon.phaseKey) : "", v: Math.round(r.moon.illum * 100), alt: Math.round(r.moon.alt) }))));
  if (r.rows.length) {
    const rows = r.rows.map((x) => tr([esc(clockAt(x.at, c.tz)), deg(x.gcAlt), deg(x.moonAlt), H ? pct(x.low) : "–", H ? pct(x.mid) : "–", H ? pct(x.high) : "–"]));
    out.push(tbl([t("sf.col.time"), t("sf.col.gc"), t("sf.col.moon"), t("sf.col.low"), t("sf.col.mid"), t("sf.col.high")], rows));
    if (!H) out.push(`<p class="muted tiny">${esc(t("sf.cloudNone"))}</p>`);
  }
  out.push(srcLine(r.srcs, res, { astro: true }));
  return card("moon", t("sf.mw.title"), out.join(""));
}

function mistHTML(sky, c, ymd, H, base, res, units) {
  const r = mistCard(sky, c, ymd, H, base);
  const out = [];
  if (r.sunrise) out.push(kv(t("sf.glow.sunrise"), esc(clockAt(r.sunrise, c.tz))));
  if (H) {
    const rows = r.rows.map((x) => tr([esc(hh(x.key)), temp(x.T, units), x.Td == null ? "–" : temp(x.Td, units) + (x.tdCalc ? "*" : ""), x.spread == null ? "–" : (units === "imperial" ? Math.round(x.spread * 9 / 5) : num(x.spread)) + "°", pct(x.rh), esc(wind(x.wind, units)), pct(x.low), x.vis == null ? "–" : esc(dist(x.vis, units))], x.sunrise ? "sf-hl" : ""));
    out.push(tbl([t("sf.col.time"), t("sf.col.temp"), t("sf.col.dew"), t("sf.col.spread"), t("sf.col.rh"), t("sf.col.wind"), t("sf.col.low"), t("sf.col.vis")], rows));
    if (r.tdCalc) out.push(`<p class="muted tiny">${esc(t("sf.mist.tdCalc"))}</p>`);
  } else out.push(`<p>${nd()}</p>`);
  out.push(`<p class="muted tiny">${esc(t("sf.mist.noBase"))}</p>`);
  out.push(`<details class="sf-guide"><summary>${esc(t("sf.mist.guideH"))}</summary><p class="tiny">${esc(t("sf.mist.guide"))}</p></details>`);
  out.push(srcLine(r.srcs, res, { astro: !!r.sunrise }));
  return card("fog", t("sf.mist.title"), out.join(""));
}

function rbHTML(sky, c, ymd, H, base, res) {
  const r = rainbowCard(sky, c, ymd, H, base);
  const out = [`<p class="muted tiny">${esc(t("sf.rb.note"))}</p>`];
  if (!H) out.push(`<p>${nd()}</p>`);
  else if (!r.lowSunHours) out.push(`<p class="sf-note">${esc(t("sf.rb.noLowSun"))}</p>`);
  else if (!r.rows.length) out.push(`<p class="sf-note">${esc(t("sf.rb.none"))}</p>`);
  else {
    const rows = r.rows.map((x) => tr([esc(hh(x.key)), deg(x.sunAlt), pct(x.pp), pct(x.cloud), deg(x.antiAz), deg(x.topAlt)]));
    out.push(tbl([t("sf.col.time"), t("sf.col.sunAlt"), t("sf.col.pp"), t("sf.col.cloud"), t("sf.col.anti"), t("sf.col.top")], rows));
  }
  out.push(srcLine(r.srcs, res, { astro: true }));
  return card("rain", t("sf.rb.title"), out.join(""));
}

function visHTML(c, ymd, H, base, res, units, air, isToday) {
  const r = visibilityCard(c, ymd, H, base);
  const out = [];
  if (H && r.maxVis != null) out.push(kv(t("sf.vis.max"), `${esc(dist(r.maxVis, units))} <small class="muted">${esc(hh(r.maxKey))}</small>`));
  if (H) out.push(tbl([t("sf.col.time"), t("sf.col.vis"), t("sf.col.rh")], r.rows.map((x) => tr([esc(hh(x.key)), x.vis == null ? "–" : esc(dist(x.vis, units)), pct(x.rh)]))));
  else out.push(`<p>${nd()}</p>`);
  // 미세먼지: 지금 측정값(예보 아님) — 오늘만, 값·등급 그대로
  const extra = [];
  if (isToday) {
    if (air && (air.pm10 != null || air.pm25 != null)) {
      const g = airGrade(air.pm10, air.pm25);
      const one = (lab, v, gk) => `${esc(lab)} <b class="air-${gk || ""}">${v != null ? Math.round(v) : "–"}</b>${gk ? ` ${esc(t("air.grade." + gk))}` : ""}`;
      out.push(`<div class="sf-air"><span class="muted">${esc(t("sf.vis.airNow"))}${air.time ? " · " + esc(String(air.time).slice(-5)) : ""}</span><div>${one(t("air.pm10"), air.pm10, g.pm10)} · ${one(t("air.pm25"), air.pm25, g.pm25)} <small class="muted">µg/m³</small></div></div>`);
      extra.push(air.src === "airkorea" ? t("air.src.airkorea") + (air.station ? " " + air.station : "") : t("air.src.cams"));
    } else out.push(`<p class="muted tiny">${esc(t("sf.vis.airNone"))}</p>`);
  } else out.push(`<p class="muted tiny">${esc(t("sf.vis.airToday"))}</p>`);
  out.push(srcLine(r.srcs, res, { extra }));
  return card("mountain", t("sf.vis.title"), out.join(""));
}

function glowHTML(sky, c, ymd, H, base, res) {
  const r = glowCard(sky, c, ymd, H, base);
  const out = [];
  if (r.polar) out.push(`<p class="sf-note">${esc(t(r.polar === "down" ? "sf.glow.polarDown" : "sf.glow.polarUp"))}</p>`);
  const pair = (iv) => (iv && iv[0] && iv[1] ? range(iv[0], iv[1], c.tz) : "–");
  out.push(`<div class="sf-glow">
    <div><h4>${esc(t("sf.glow.am"))}</h4>${kv(t("sf.glow.sunrise"), esc(clockAt(r.sunrise, c.tz)))}${kv(t("sf.glow.blue"), pair(r.blue?.am))}${kv(t("sf.glow.golden"), pair(r.golden?.am))}</div>
    <div><h4>${esc(t("sf.glow.pm"))}</h4>${kv(t("sf.glow.sunset"), esc(clockAt(r.sunset, c.tz)))}${kv(t("sf.glow.golden"), pair(r.golden?.pm))}${kv(t("sf.glow.blue"), pair(r.blue?.pm))}</div></div>`);
  if (H && (r.rise || r.set)) {
    const row = (lab, x) => (x ? tr([`${esc(lab)} <small class="muted">${esc(hh(x.key))}</small>`, pct(x.high), pct(x.mid), pct(x.low)]) : "");
    out.push(tbl([t("sf.glow.cloudAt"), t("sf.col.high"), t("sf.col.mid"), t("sf.col.low")], [row(t("sf.glow.sunrise"), r.rise), row(t("sf.glow.sunset"), r.set)]));
  } else if (!H) out.push(`<p class="muted tiny">${esc(t("sf.cloudNone"))}</p>`);
  out.push(srcLine(r.srcs, res, { astro: true }));
  return card("sunrise", t("sf.glow.title"), out.join(""));
}

function metHTML(sky, c, ymd) {
  const r = meteorCard(sky, c, ymd);
  const out = [];
  const n = r.next;
  if (n) {
    out.push(kv(t("sf.met.next"), `${esc(t("sf.meteor." + n.key))}<br><small class="muted">${esc(monthDay(n.peakYmd, lang()))} · ${esc(n.days === 0 ? t("sf.met.today") : t("sf.met.inDays", { d: n.days }))}</small>`));
    out.push(kv(t("sf.met.zhr"), esc(t("sf.met.zhrV", { v: n.zhr }))));
    out.push(kv(t("sf.met.moonAt"), esc(t("sf.moon", { phase: n.moonPhaseKey ? t(n.moonPhaseKey) : "", v: Math.round(n.moonIllum * 100), alt: Math.round(n.moonAlt) }))));
    if (n.moonRise || n.moonSet) out.push(kv(t("sf.met.moonRS"), esc(t("moon.riseSet", { rise: clockAt(n.moonRise, c.tz), set: clockAt(n.moonSet, c.tz) }))));
    if (n.radiantAlt != null) out.push(kv(t("sf.met.radiant"), deg(n.radiantAlt)));
    out.push(kv(t("sf.met.range"), esc(`${monthDay("2000-" + n.active[0], lang())}–${monthDay("2000-" + n.active[1], lang())}`)));
  }
  if (r.activeNow.length) out.push(`<p class="tiny">${esc(t("sf.met.active", { list: r.activeNow.map((k) => t("sf.meteor." + k)).join(", ") }))}</p>`);
  out.push(`<p class="muted tiny">${esc(t("sf.met.approx"))}</p>`);
  out.push(srcLine([], null, { astro: true, extra: [t("sf.met.imo")] }));
  return card("star", t("sf.met.title"), out.join(""));
}

/* ---------- 화면 ---------- */
export function renderShootcast(root, ctx) {
  const st = ctx.store.get(), cities = ctx.store.ordered(), units = st.units;
  const head = header(t("shoot.forecast"), { backLabel: t("back") });
  if (!cities.length) { root.innerHTML = head + `<p class="pad muted">${esc(t("error.noCity"))}</p>`; return; }
  const c = cities.find((x) => x.id === pickCity) || cities[0];
  pickCity = c.id;
  const days = shootDays(c.tz, 3);
  const di = Math.max(0, Math.min(2, pickDay)), ymd = days[di];
  const cityBtns = cities.length > 1 ? `<div class="sf-cities" role="group" aria-label="${esc(t("sf.pickCity"))}">${cities.map((x) => `<button type="button" data-city="${esc(x.id)}" class="${x.id === c.id ? "on" : ""}" aria-pressed="${x.id === c.id}">${esc(cityName(x))}</button>`).join("")}</div>` : "";
  const dayBtns = `<div class="seg sf-days" role="group" aria-label="${esc(t("sf.pickDay"))}">${days.map((d, k) => `<button type="button" data-day="${k}" class="${k === di ? "on" : ""}" aria-pressed="${k === di}"><b>${esc(dayLabel(d, days[0], lang()))}</b><small>${esc(monthDay(d, lang()))}</small></button>`).join("")}</div>`;
  root.innerHTML = head + `<div class="pad sf">${cityBtns}${dayBtns}
    <p class="muted tiny sf-tz">${esc(t("sf.tzNote", { city: cityName(c), tz: c.tz }))}</p>
    <section class="card sf-card sf-road" hidden></section>
    <div class="sf-body"></div>${asPublishedNote()}</div>`;
  const body = root.querySelector(".sf-body");
  // HS 12-08 — 가는 길 도로 상태(기상청 CCTV, 지금 값이라 오늘만). 깃발 roadwx 꺼짐·한국 밖이면 숨김
  mountRoadCard(di === 0 ? root.querySelector(".sf-road") : null, di === 0 ? { lat: c.lat, lon: c.lon, name: cityName(c) } : null, ctx);
  root.querySelector(".sf").addEventListener("click", (e) => {
    const b = e.target.closest("[data-city],[data-day]");
    if (!b) return;
    if (b.dataset.city) { pickCity = b.dataset.city; }
    else pickDay = +b.dataset.day;
    renderShootcast(root, ctx);
  });

  const sky = S();
  const draw = (res, air, loading) => {
    if (!root.isConnected) return;
    const H = res?.wx?.hourly || null, base = res?.src || "om";
    const isToday = di === 0;
    const parts = [];
    if (loading) parts.push(`<p class="muted tiny sf-loading">${esc(t("loading"))}…</p>`);
    else if (!H) parts.push(`<p class="notice">${esc(t("sf.wxNone"))}</p>`);
    else if (res.stale) parts.push(`<p class="muted tiny">${esc(t("src.stale", { min: Math.max(1, Math.round((Date.now() - res.at) / 6e4)) }))}</p>`);
    if (!sky) parts.push(`<p class="notice">${esc(t("sf.noSky"))}</p>`);
    const safe = (fn) => { try { return fn(); } catch (e) { console.warn("shootcast", e); return ""; } };
    if (sky) {
      parts.push(safe(() => mwHTML(sky, c, ymd, H, base, res)));
      parts.push(safe(() => mistHTML(sky, c, ymd, H, base, res, units)));
      parts.push(safe(() => rbHTML(sky, c, ymd, H, base, res)));
    }
    parts.push(safe(() => visHTML(c, ymd, H, base, res, units, air, isToday)));
    if (sky) {
      parts.push(safe(() => glowHTML(sky, c, ymd, H, base, res)));
      parts.push(safe(() => metHTML(sky, c, ymd)));
    }
    if (res?.at && H) parts.push(`<p class="muted tiny sf-at">${esc(t("sf.fetched", { time: dateToLocal(new Date(res.at), c.tz).slice(11, 16) }))}</p>`);
    body.innerHTML = parts.join("");
  };
  const peek = peekWeather(c);
  draw(peek, null, !peek || peek.stale);
  const airP = di === 0 ? getAir(c).catch(() => null) : Promise.resolve(null);
  Promise.all([getWeather(c).catch(() => peek), airP]).then(([res, air]) => {
    if (pickCity !== c.id || pickDay !== di) return;
    draw(res, air, false);
  });
}
