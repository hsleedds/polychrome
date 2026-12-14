/* 화산·지진 (SPEC 4.8) — 지진은 실시간 발생 정보만(예보 불가), 화산은 공식 경보 단계·공식 링크만. 「안전」 판단 없음. */
import { SB_URL, SB_KEY } from "../config.js";
import { tfetch, cacheGet, cachePut, flag } from "../data.js";
import { t, lang, cityName, dataLang, locale } from "../i18n.js";
import { esc, header } from "./dom.js";
import { icon } from "../icons.js";
import {
  normUsgs, normServer, mergeQuakes, savedCities, filterQuakes, bandEvents, isStale, usgsVolcMap, volcanoStatus,
  colorRank, nearestCity, QUAKE_STALE_MIN,
} from "../quake-calc.js";

// USGS 실시간 요약 피드 (매분 갱신, 미국 정부 공개 자료 — 출처 표시: U.S. Geological Survey)
const USGS_FEED = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/";
// USGS Volcano Hazards Program HANS 공개 API (미국 화산만)
const USGS_VOLC = "https://volcanoes.usgs.gov/hans-public/api/volcano/getMonitoredVolcanoes";
const MAX_ROWS = 40;

/* 화면 선택값 (이 화면 동안만 유지) */
const ui = { period: "day", mode: "near", radius: 300 };

/* ---------- 자료 ---------- */
let qP = null, vP = null, volcJsonP = null;
/** 지진 목록: quakes 함수(스위치 on) → 실패하면 USGS 피드 직접. {items, fetchedAt, via, kma, volc} | null */
export function getQuakes({ force = false } = {}) {
  const c = cacheGet("vq:quakes", 5);
  if (c?.fresh && !force) return Promise.resolve(c.v);
  if (qP) return qP;
  qP = (async () => {
    let out = null;
    if (flag("quakes")) {
      try {
        const r = await tfetch(SB_URL + "/functions/v1/quakes", { headers: { apikey: SB_KEY } }, 7000);
        if (r.ok) {
          const j = await r.json();
          if (j?.ok && Array.isArray(j.items)) out = { items: normServer(j), fetchedAt: Date.parse(j.fetchedAt) || Date.now(), via: "fn", kma: j.sources?.kma === "ok", volc: Array.isArray(j.volc) && j.volc.length ? j.volc : null };
        }
      } catch { /* 함수 없음 → USGS 직접 */ }
    }
    if (!out) {
      const get = async (name) => { const r = await tfetch(USGS_FEED + name, {}, 9000); if (!r.ok) throw new Error(name + " " + r.status); return r.json(); };
      const [d, w] = await Promise.allSettled([get("2.5_day.geojson"), get("4.5_week.geojson")]);
      const ok = [d, w].filter((x) => x.status === "fulfilled").map((x) => x.value);
      if (ok.length) {
        const gen = Math.min(...ok.map((g) => +g?.metadata?.generated || Date.now()));
        out = { items: mergeQuakes(...ok.map(normUsgs)), fetchedAt: gen, via: "usgs", kma: false, volc: null };
      }
    }
    if (out) cachePut("vq:quakes", { ...out, items: out.items.slice(0, 1500) });
    else if (c) out = { ...c.v, cached: true }; // 오래된 자료라도 보여 주고 「오래된 자료」 표시
    return out;
  })().finally(() => { qP = null; });
  return qP;
}

/** USGS 화산 경보 단계: 함수가 준 것 → 없으면 브라우저에서 직접(실패하면 null → 링크만) */
function getUsgsVolc(fromFn) {
  if (fromFn) { const v = { list: fromFn, at: Date.now() }; cachePut("vq:volc", v); return Promise.resolve(v); }
  const c = cacheGet("vq:volc", 60);
  if (c?.fresh) return Promise.resolve(c.v);
  if (vP) return vP;
  vP = tfetch(USGS_VOLC, {}, 8000).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!Array.isArray(j)) throw new Error("shape");
    const list = j.map((x) => ({ volcano_name: x.volcano_name, vnum: x.vnum, sent_utc: x.sent_utc, sent_unixtime: x.sent_unixtime, alert_level: x.alert_level, color_code: x.color_code, notice_url: x.notice_url }));
    const v = { list, at: Date.now() }; cachePut("vq:volc", v); return v;
  }).catch(() => c?.v || null).finally(() => { vP = null; });
  return vP;
}

function loadVolcanoes() {
  if (!volcJsonP) volcJsonP = fetch("data/volcanoes.json").then((r) => { if (!r.ok) throw new Error("volcanoes " + r.status); return r.json(); })
    .catch((e) => { console.warn(e); volcJsonP = null; return null; });
  return volcJsonP;
}

/* ---------- 표시 도우미 ---------- */
const L = () => dataLang();
const nm = (o) => (L() === "en" ? o.name_en || o.name_ko : o.name_ko || o.name_en);
const fmt = (ms, tz) => {
  try {
    return new Intl.DateTimeFormat(locale(), { timeZone: tz, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
  } catch { return new Date(ms).toISOString().slice(5, 16).replace("T", " "); }
};
const ymdUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
const kmTxt = (km) => (km < 10 ? km.toFixed(1) : String(Math.round(km)));
const magCls = (m) => (m == null ? "" : m >= 6 ? " vq-m6" : m >= 5 ? " vq-m5" : m >= 4 ? " vq-m4" : "");
const ago = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 6e4)); return m < 60 ? t("vq.agoMin", { n: m }) : m < 48 * 60 ? t("vq.agoHour", { n: Math.round(m / 60) }) : t("vq.agoDay", { n: Math.round(m / 1440) }); };
const ext = (url, label, cls = "vq-link") => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;
const seg = (name, val, opts, aria) => `<div class="seg vq-seg" role="radiogroup" aria-label="${esc(aria)}">${opts.map(([v, label]) => `<button type="button" role="radio" aria-checked="${String(v) === String(val)}" class="${String(v) === String(val) ? "on" : ""}" data-vq="${name}" data-v="${v}">${esc(label)}</button>`).join("")}</div>`;

/* ---------- 화면 ---------- */
export function renderQuake(root, ctx) {
  const cities = savedCities(ctx.store.get());
  root.innerHTML = header(t("shoot.quake"), { backLabel: t("back") }) + `<div class="pad vq">
    <div class="vq-band-slot"></div>
    <section class="card vq-eq"><h2 class="card-h">${icon("volcano", { cls: "sm" })}${esc(t("vq.eq.title"))}</h2>
      <p class="tiny muted vq-lead">${esc(t("vq.eq.lead"))}</p>
      <div class="vq-ctl"></div><div class="vq-list" aria-live="polite"><p class="muted tiny">${esc(t("vq.loading"))}</p></div><div class="vq-meta tiny muted"></div></section>
    <section class="card vq-volc"><h2 class="card-h">${icon("mountain", { cls: "sm" })}${esc(t("vq.vo.title"))}</h2>
      <p class="tiny muted vq-lead">${esc(t("vq.vo.lead"))}</p><div class="vq-vlist"><p class="muted tiny">${esc(t("vq.loading"))}</p></div></section>
    <section class="card vq-ash"><h2 class="card-h">${esc(t("vq.ash.title"))}</h2><div class="vq-ash-list"></div></section>
    <p class="vq-foot tiny muted">${esc(t("vq.foot"))}<br>${esc(t("vq.credit"))}</p></div>`;

  let data = null;
  const paintEq = () => {
    const ctl = root.querySelector(".vq-ctl"), list = root.querySelector(".vq-list"), meta = root.querySelector(".vq-meta");
    if (!ctl) return;
    ctl.innerHTML = seg("period", ui.period, [["day", t("vq.p.day")], ["week", t("vq.p.week")]], t("vq.p.aria"))
      + seg("mode", ui.mode, [["near", t("vq.m.near")], ["world", t("vq.m.world")]], t("vq.m.aria"))
      + (ui.mode === "near" ? seg("radius", ui.radius, [[300, "300 km"], [1000, "1000 km"]], t("vq.r.aria")) : "");
    // 받는 중에는 「불러오는 중」, 받기가 끝났는데 없을 때만 실패 문구(12-15 가상 시험: 처음 3~5초 실패 문구가 먼저 떴음)
    if (!data) { list.innerHTML = loading ? `<p class="muted"><span class="spin sm" aria-hidden="true"></span> ${esc(t("loading"))}</p>` : `<p class="muted">${esc(t("vq.eq.fail"))}</p>`; meta.innerHTML = ""; return; }
    const rows = filterQuakes(data.items, { period: ui.period, mode: ui.mode, radiusKm: ui.radius, cities, now: Date.now() });
    list.innerHTML = rows.length
      ? `<ul class="vq-rows">${rows.slice(0, MAX_ROWS).map(rowHtml).join("")}</ul>${rows.length > MAX_ROWS ? `<p class="tiny muted">${esc(t("vq.more", { n: rows.length - MAX_ROWS }))}</p>` : ""}`
      : `<p class="muted vq-empty">${esc(t(ui.mode === "near" ? "vq.emptyNear" : "vq.emptyWorld", { km: ui.radius }))}</p>`;
    const stale = isStale(data.fetchedAt, Date.now(), QUAKE_STALE_MIN);
    meta.innerHTML = `<p>${esc(t("vq.src", { src: data.via === "fn" && data.kma ? t("vq.srcKmaUsgs") : t("vq.srcUsgs") }))} · ${esc(t("vq.fetched", { time: fmt(data.fetchedAt, "Asia/Seoul") }))}${stale ? ` <span class="vq-stale">${esc(t("vq.stale"))}</span>` : ""}</p>
      <p>${esc(t("vq.coverage"))}</p>${data.via === "fn" && data.kma ? "" : `<p>${esc(t("vq.kmaOff"))} ${ext("https://www.weather.go.kr/", t("vq.kmaLink"))}</p>`}`;
  };
  const rowHtml = ({ q, near }) => {
    const localTz = near && near.km <= 1000 ? near.city.tz : "UTC";
    const local = localTz === "Asia/Seoul" ? "" : `<span>${esc(localTz === "UTC" ? t("vq.utc") : t("vq.localAt", { city: cityName(near.city) }))} ${esc(fmt(q.time, localTz))}</span>`;
    const srcLabel = q.source === "kma" ? t("vq.kma") : "USGS";
    return `<li class="vq-row"><span class="vq-mag${magCls(q.mag)}" aria-label="${esc(t("vq.magAria", { m: q.mag?.toFixed(1) ?? "?" }))}"><small>M</small>${esc(q.mag != null ? q.mag.toFixed(1) : "?")}</span>
      <div class="vq-body"><b class="vq-place">${esc(q.place || t("vq.noPlace"))}</b>
        <div class="vq-sub tiny"><span>KST ${esc(fmt(q.time, "Asia/Seoul"))}</span>${local}<span class="muted">${esc(ago(q.time))}</span></div>
        <div class="vq-sub tiny muted">${q.depthKm != null ? `<span>${esc(t("vq.depth", { km: kmTxt(q.depthKm) }))}</span>` : ""}${near ? `<span>${esc(t("vq.nearCity", { city: cityName(near.city), km: kmTxt(near.km) }))}</span>` : ""}
          ${q.url ? ext(q.url, srcLabel) : `<span>${esc(srcLabel)}</span>`}</div>
        ${q.tsunami ? `<div class="vq-tsu tiny">${esc(t("vq.tsunamiFlag"))}</div>` : ""}${q.note ? `<div class="tiny muted">${esc(q.note)}</div>` : ""}</div></li>`;
  };
  const paintBand = () => {
    const slot = root.querySelector(".vq-band-slot"); if (!slot) return;
    const ev = data ? bandEvents(data.items, cities, Date.now()) : [];
    slot.innerHTML = ev.length ? `<div class="vq-band" role="alert"><b>${esc(t("vq.band.title"))}</b><ul>${ev.slice(0, 3).map((e) => `<li>M${esc(e.q.mag.toFixed(1))} · ${esc(e.q.place || "")} — ${esc(t("vq.band.km", { city: cityName(e.city), km: kmTxt(e.km) }))} · ${esc(ago(e.q.time))}${e.q.tsunami ? ` · ${esc(t("vq.band.tsu"))}` : ""}</li>`).join("")}</ul><small>${esc(t("vq.band.rule"))}</small></div>` : "";
  };

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-vq]"); if (!b) return;
    const k = b.dataset.vq, v = b.dataset.v;
    if (k === "radius") ui.radius = +v; else ui[k] = v;
    paintEq();
  });

  let loading = true;
  paintEq();
  getQuakes().then((d) => {
    if (!root.isConnected) return;
    loading = false; data = d; paintBand(); paintEq();
    paintVolcanoes(root, cities, d?.volc || null);
  }).catch((e) => { console.warn(e); loading = false; if (root.isConnected) { paintEq(); paintVolcanoes(root, cities, null); } });
}

async function paintVolcanoes(root, cities, volcFromFn) {
  const [j, live] = await Promise.all([loadVolcanoes(), getUsgsVolc(volcFromFn)]);
  const box = root.querySelector(".vq-vlist"), ashBox = root.querySelector(".vq-ash-list");
  if (!box || !root.isConnected) return;
  if (!j) { box.innerHTML = `<p class="muted">${esc(t("vq.vo.fail"))}</p>`; return; }
  const map = live ? usgsVolcMap(live.list) : null;
  // 나라별 묶음, 저장한 도시에서 가까운 나라부터
  const groups = new Map();
  for (const v of j.volcanoes) { if (!groups.has(v.src + ":" + v.country)) groups.set(v.src + ":" + v.country, []); groups.get(v.src + ":" + v.country).push(v); }
  const gs = [...groups.values()].map((vs) => ({ vs, km: Math.min(...vs.map((v) => nearestCity(v, cities)?.km ?? Infinity)) })).sort((a, b) => a.km - b.km);
  const src = (k) => j.sources[k];
  box.innerHTML = gs.map(({ vs }) => {
    const s = src(vs[0].src), scheme = j.schemes[vs[0].src];
    return `<div class="vq-grp"><div class="vq-grp-h"><b>${esc(t("vq.country." + vs[0].country))}</b><span class="tiny muted">${esc(nm(s))}</span></div>
      <ul class="vq-vrows">${vs.map((v) => volcRow(v, map, live, j)).join("")}</ul>
      <details class="vq-how tiny"><summary>${esc(t("vq.vo.how"))}</summary><p>${esc(scheme[L()])}</p><p class="muted">${esc(t("vq.vo.by", { src: nm(s) }))}</p></details></div>`;
  }).join("") + (map ? "" : `<p class="tiny muted">${esc(t("vq.vo.liveOff"))}</p>`);
  if (ashBox) ashBox.innerHTML = `<p class="tiny muted">${esc(t("vq.ash.lead"))}</p><ul class="vq-ashrows">${j.ash.map((a) => `<li>${ext(a.url, nm(a))}</li>`).join("")}</ul>`;
}

function volcRow(v, map, live, j) {
  const st = volcanoStatus(v, map, { fetchedAt: live?.at ?? null, checked: j.checked, now: Date.now() });
  const links = (v.links || []).map((l) => ext(l.url, t("vq.vo.link." + l.k), "vq-link vq-chiplink")).join("");
  let status;
  if (st.kind === "live") {
    const r = colorRank(st.color);
    status = `<span class="vq-lvl vq-c${r}">${esc([st.level, st.color].filter(Boolean).join(" · ") || "—")}</span>
      <span class="tiny muted">${esc(t("vq.vo.issued", { d: st.sentAt ? ymdUtc(st.sentAt) : "—" }))} · ${esc(t("vq.vo.liveSrc"))}${st.stale ? ` <span class="vq-stale">${esc(t("vq.stale"))}</span>` : ""}</span>
      ${st.url ? ext(st.url, t("vq.vo.notice")) : ext(j.sources.usgs.url, t("vq.vo.official"))}`;
  } else {
    status = `${ext(j.sources[v.src]?.url || j.sources.usgs.url, t("vq.vo.official"))}<span class="tiny muted">${esc(t("vq.vo.checked", { d: j.checked }))}${st.stale ? ` <span class="vq-stale">${esc(t("vq.vo.recheck"))}</span>` : ""}</span>`;
  }
  return `<li class="vq-vrow"><div class="vq-vname"><b>${esc(nm(v))}</b></div><div class="vq-vstat">${status}</div>${links ? `<div class="vq-vlinks">${links}</div>` : ""}</li>`;
}
