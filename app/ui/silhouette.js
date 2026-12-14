/* 실루엣 미리보기 (#/shoot/silhouette): 구조물 + 촬영 위치 + 날짜 → 그 자리에서 본 구조물 실루엣·지형 지평선,
 * 해·달의 하루 궤적(실제 각크기), 달 위상·밝은 가장자리 기울기, 시각 슬라이더·재생, 가림 색, 한 줄 요약.
 * 천문 계산이므로 SPEC 11(예보 아님)에 해당하지 않는다. 계산: core/sky-core.js · core/landmark-core.js · (있으면) core/terrain-core.js */
import { t, lang, locale } from "../i18n.js";
import { esc, header, actionSheet } from "./dom.js";
import { S, sunPos, moonPos, moonPhaseName } from "../core.js";
import { dateToLocal, localToDate, addDays } from "../format.js";
import { safeStorage } from "../state.js";
import {
  makeView, chooseWindow, samplePath, aboveSpan, overlapWindows, runs, moonLitPath, phaseRotation,
  lensFov, hourTicks, pathSegments, worstState, horizonState, unwrapAz, wrap180, viewWindows,
} from "../silhouette-calc.js";
import { createScan, skyState, groupDays, scanKey, alignBand, bandHit } from "../align-finder.js";
import { buildingSource, buildingsNear, buildingPolygons } from "../buildings.js";

/* 서울 랜드마크만 있으므로 시간대는 서울 고정 (다른 나라 구조물이 생기면 landmark.tz 로) */
const TZ = "Asia/Seoul";
const G = globalThis;
const LC = () => G.LandmarkCore || null;
const TC = () => (G.TerrainCore && typeof G.TerrainCore.horizonProfile === "function" ? G.TerrainCore : null);
const LENSES = [24, 35, 50, 85, 135, 200, 400, 800];
const MIN_ALT = -2;
const W = 1000, H = 720;

/* 촬영지 프리셋 — 모두 「대략적인」 위치·지면 고도(elevM, 지형 자료가 없을 때만 씀). 지도에서 확인한 값이 아님 */
const PRESETS = {
  "n-seoul-tower": [
    { ko: "응봉산 팔각정", en: "Eungbongsan pavilion", lat: 37.5497, lon: 127.0310, elevM: 80 },
    { ko: "노들섬", en: "Nodeul Island", lat: 37.5177, lon: 126.9586, elevM: 15 },
    { ko: "낙산공원", en: "Naksan Park", lat: 37.5806, lon: 127.0075, elevM: 110 },
  ],
  "lotte-world-tower": [
    { ko: "석촌호수 서호", en: "Seokchon Lake (west)", lat: 37.5089, lon: 127.0985, elevM: 18 },
    { ko: "올림픽공원 몽촌토성", en: "Olympic Park (Mongchon)", lat: 37.5197, lon: 127.1176, elevM: 40 },
    { ko: "뚝섬한강공원", en: "Ttukseom Hangang Park", lat: 37.5295, lon: 127.0700, elevM: 8 },
    { ko: "남한산성 서문", en: "Namhansanseong West Gate", lat: 37.4793, lon: 127.1747, elevM: 440 },
  ],
  "63-square": [
    { ko: "노들섬", en: "Nodeul Island", lat: 37.5177, lon: 126.9586, elevM: 15 },
    { ko: "선유도공원", en: "Seonyudo Park", lat: 37.5430, lon: 126.8996, elevM: 12 },
    { ko: "이촌한강공원", en: "Ichon Hangang Park", lat: 37.5180, lon: 126.9770, elevM: 8 },
  ],
  "parc1": [
    { ko: "선유도공원", en: "Seonyudo Park", lat: 37.5430, lon: 126.8996, elevM: 12 },
    { ko: "노들섬", en: "Nodeul Island", lat: 37.5177, lon: 126.9586, elevM: 15 },
  ],
  "national-assembly": [
    { ko: "선유도공원", en: "Seonyudo Park", lat: 37.5430, lon: 126.8996, elevM: 12 },
    { ko: "망원한강공원", en: "Mangwon Hangang Park", lat: 37.5547, lon: 126.8964, elevM: 8 },
  ],
  "gwanghwamun": [
    { ko: "광화문광장 세종대왕상", en: "Gwanghwamun Square (King Sejong)", lat: 37.5715, lon: 126.9769, elevM: 34 },
    { ko: "광화문광장 남쪽", en: "Gwanghwamun Square (south)", lat: 37.5695, lon: 126.9768, elevM: 32 },
  ],
  "sungnyemun": [
    { ko: "서울로7017", en: "Seoullo 7017", lat: 37.5575, lon: 126.9715, elevM: 40 },
    { ko: "남대문시장 입구", en: "Namdaemun Market entrance", lat: 37.5592, lon: 126.9772, elevM: 28 },
  ],
  "banpo-bridge": [
    { ko: "서래섬", en: "Seorae Island", lat: 37.5085, lon: 126.9905, elevM: 7 },
    { ko: "이촌한강공원", en: "Ichon Hangang Park", lat: 37.5180, lon: 126.9770, elevM: 8 },
  ],
  "dongjak-bridge": [
    { ko: "이촌한강공원", en: "Ichon Hangang Park", lat: 37.5180, lon: 126.9770, elevM: 8 },
    { ko: "노들섬", en: "Nodeul Island", lat: 37.5177, lon: 126.9586, elevM: 15 },
  ],
  "jamsil-cheongdam-bridges": [
    { ko: "뚝섬한강공원", en: "Ttukseom Hangang Park", lat: 37.5295, lon: 127.0700, elevM: 8 },
    { ko: "잠실한강공원", en: "Jamsil Hangang Park", lat: 37.5185, lon: 127.0830, elevM: 8 },
  ],
};

/* ---------- 저장 (store 는 모르는 키를 지우므로 별도 키) ---------- */
const KEY = "pc:silhouette:v1";
const st = safeStorage(typeof localStorage !== "undefined" ? localStorage : null);
function loadPrefs() {
  try { const o = JSON.parse(st.get(KEY) || "null"); return o && typeof o === "object" ? o : {}; } catch { return {}; }
}
function savePrefs(p) {
  const { id, body, lat, lon, eye, zoom, lens, preset, bld } = p;
  st.set(KEY, JSON.stringify({ id, body, lat, lon, eye, zoom, lens, preset, bld }));
}

/* ---------- 내 촬영지 (사용자가 추가, 기기에만 저장 — 서버로 보내지 않음) ---------- */
const SPOTS_KEY = "pc:silhouette:spots:v1", SPOTS_MAX = 30;
function loadSpots() {
  try { const a = JSON.parse(st.get(SPOTS_KEY) || "[]"); return Array.isArray(a) ? a.filter((x) => x && isFinite(x.lat) && isFinite(x.lon) && typeof x.name === "string").slice(0, SPOTS_MAX) : []; } catch { return []; }
}
function saveSpots(a) { st.set(SPOTS_KEY, JSON.stringify(a.slice(0, SPOTS_MAX))); }
/** "37.5497, 127.031" · "37.5497 127.031" · "N37.5 E127.0" 같은 붙여넣기 → {lat, lon} | null */
export function parseLatLon(text) {
  const m = String(text || "").replace(/[NnEe°]/g, " ").match(/(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/* ---------- 자료 ---------- */
let libP = null;
function loadLibrary() {
  if (!libP) {
    libP = fetch("data/landmarks.json").then((r) => { if (!r.ok) throw new Error("landmarks " + r.status); return r.json(); })
      .then((j) => { LC().setLibrary(j); return j; })
      .catch((e) => { libP = null; throw e; });
  }
  return libP;
}
const findCache = new Map(); // scanKey → 겹치는 창 목록 (같은 구조물·위치·눈높이·천체·시작일이면 다시 계산 안 함)
const FIND_DAYS = 365, FIND_SHOW = 8; // 처음 보이는 줄 수 (긴 연속 묶음은 처음·마지막만)
const terrainCache = new Map(); // "lat,lon,eye" → Promise<profile|null>
function loadTerrain(lat, lon, eyeM) {
  const T = TC(); if (!T) return null;
  const k = `${lat.toFixed(4)},${lon.toFixed(4)},${eyeM}`;
  if (!terrainCache.has(k)) {
    const p = (async () => {
      const src = T.terrariumSource();
      // 타일을 못 받으면 고도가 모두 비고(null) 프로파일은 해수면 하한만 남는다 → 받은 비율로 실패 판정
      let okFrac = 0, groundOk = false;
      const probe = { ...src, elevations: async (pts) => {
        // 깨진 타일(-500~9000 m 밖)은 「못 받음」으로 — 시험에서 32512 m 같은 값이 그대로 쓰였음(12-15)
        const r = (await src.elevations(pts)).map((v) => (typeof v === "number" && v > -500 && v < 9000 ? v : null));
        okFrac = r.filter((v) => typeof v === "number" && isFinite(v)).length / Math.max(1, r.length);
        groundOk = typeof r[0] === "number" && isFinite(r[0]);
        return r;
      } };
      const prof = await T.horizonProfile(probe, { lat, lon, eyeM, maxKm: 40, stepDeg: 0.25, nearKm: 0.2, snapKm: 0.2 });
      if (!prof || okFrac < 0.5) return null;
      if (!groundOk) prof.groundM = NaN; // 관측점 고도는 모름 → 프리셋 값/0 m
      return { prof, src };
    })().catch((e) => { console.warn("terrain", e); terrainCache.delete(k); return null; });
    terrainCache.set(k, p);
  }
  return terrainCache.get(k);
}
const horizonAt = (terr, az) => { try { const h = G.TerrainCore.horizonAt(terr.prof, ((az % 360) + 360) % 360); return isFinite(h) ? h : null; } catch { return null; } };

const lmName = (l) => (l ? (lang() !== "ko" ? l.name.en : l.name.ko) : "");
const pName = (p) => (lang() !== "ko" ? p.en : p.ko);
const hm = (ms) => dateToLocal(new Date(ms), TZ).slice(11, 16);
const span2 = (w) => (hm(w.start) === hm(w.end) ? hm(w.start) : `${hm(w.start)}–${hm(w.end)}`);
const todayYmd = () => dateToLocal(new Date(), TZ).slice(0, 10);
const fix = (v, n = 1) => (Math.round(v * 10 ** n) / 10 ** n).toFixed(n);
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);

/** 해·달 위치 (겉보기 고도). 달은 SkyCore 의 지면 고도 반영 시차·밝은 가장자리 각을 씀 */
function bodyFn(body, lat, lon, elevM) {
  const sk = S();
  if (body === "moon") {
    return (d) => {
      const m = sk?.moonPos ? sk.moonPos(d, lat, lon, elevM) : moonPos(d, lat, lon);
      return { az: m.az, alt: m.altApparent ?? m.alt, diamDeg: m.diamDeg || 0.52, illum: m.illum, phase: m.phase, brightLimb: m.brightLimb, parallactic: m.parallactic };
    };
  }
  return (d) => { const s = sunPos(d, lat, lon); return { az: s.az, alt: s.altApparent ?? s.alt, diamDeg: s.diamDeg || 0.533 }; };
}

/* ================= 화면 ================= */
export async function renderSilhouette(root, ctx) {
  root.innerHTML = header(t("shoot.silhouette"), { backLabel: t("back") }) + `<div class="pad sil"><div class="spin" aria-hidden="true"></div></div>`;
  const body = root.querySelector(".sil");
  if (!LC() || !S()) { body.innerHTML = `<p class="muted">${esc(t("sil.noCore"))}</p>`; return; }
  let lib;
  try { lib = await loadLibrary(); } catch (e) { console.warn(e); body.innerHTML = `<p class="muted">${esc(t("sil.loadFail"))}</p>`; return; }
  if (!root.isConnected) return;
  const L = LC().list(lib);

  /* ---- 상태 ---- */
  const saved = loadPrefs();
  const P = {
    id: L.some((l) => l.id === saved.id) ? saved.id : "n-seoul-tower",
    // 촬영 라인에서 넘어올 때만 date 가 들어 있음 (savePrefs 는 date 를 저장하지 않으므로 한 번만 쓰임)
    date: /^\d{4}-\d{2}-\d{2}$/.test(saved.date || "") ? saved.date : todayYmd(),
    body: saved.body === "sun" ? "sun" : "moon",
    lat: num(saved.lat), lon: num(saved.lon), eye: num(saved.eye) ?? 1.6,
    zoom: saved.zoom === "wide" ? "wide" : "fit",
    lens: LENSES.includes(saved.lens) ? saved.lens : 0,
    preset: Number.isInteger(saved.preset) ? saved.preset : 0,
    bld: saved.bld !== false, // 주변 건물 (기본 켬 — 자료가 생기면 세 보기 모두에 반영)
  };
  if (P.lat == null || P.lon == null) { const p = (PRESETS[P.id] || [])[0]; if (p) { P.lat = p.lat; P.lon = p.lon; P.preset = 0; } }
  let M = null; // 계산 결과
  let focusWin = null; // 「겹치는 날짜」에서 고른 창 {ymd, body, start, end}
  let tMs = null; // 슬라이더 시각
  let playing = false, raf = 0, lastTs = 0;
  let terr = null, terrState = "none"; // none | loading | ok | fail
  let terrKey = "";

  /* ---- 골격 ---- */
  const presetBtns = () => (PRESETS[P.id] || []).map((p, i) => `<button type="button" class="chip-btn${P.preset === i && near(p) ? " on" : ""}" data-preset="${i}" aria-pressed="${P.preset === i && near(p)}">${esc(pName(p))}</button>`).join("");
  let spots = loadSpots();
  const kmTo = (p) => { try { const l = LC().findLandmark(P.id); return l ? S().distanceKm(p.lat, p.lon, l.lat, l.lon) : null; } catch { return null; } };
  const spotBtns = () => spots.map((p, i) => { const on = near(p), d = kmTo(p);
    return `<span class="spot-chip${on ? " on" : ""}"><button type="button" class="chip-btn${on ? " on" : ""}" data-spot="${i}" aria-pressed="${on}">★ ${esc(p.name)}${d != null ? ` <small>${fix(d)} km</small>` : ""}</button><button type="button" class="spot-del" data-spot-del="${i}" aria-label="${esc(t("sil.spotDel", { name: p.name }))}">×</button></span>`; }).join("")
;
  const near = (p) => P.lat != null && Math.abs(p.lat - P.lat) < 1e-4 && Math.abs(p.lon - P.lon) < 1e-4;
  body.innerHTML = `
    <section class="card sil-ctl">
      <div class="sil-row2">
        <label class="fld"><span>${esc(t("sil.landmark"))}</span>
          <select id="sil-lm">${L.map((l) => `<option value="${esc(l.id)}"${l.id === P.id ? " selected" : ""}>${esc(lmName(l))}</option>`).join("")}</select></label>
        <label class="fld"><span>${esc(t("sil.date"))}</span><input id="sil-date" type="date" value="${esc(P.date)}" required></label>
      </div>
      <div class="fld"><span id="sil-body-l">${esc(t("sil.body"))}</span>
        <div class="seg" role="group" aria-labelledby="sil-body-l">
          <button type="button" data-body="sun" aria-pressed="${P.body === "sun"}" class="${P.body === "sun" ? "on" : ""}">☀︎ ${esc(t("sil.sun"))}</button>
          <button type="button" data-body="moon" aria-pressed="${P.body === "moon"}" class="${P.body === "moon" ? "on" : ""}">☾ ${esc(t("sil.moon"))}</button>
        </div></div>
      <fieldset class="fld sil-pos"><legend>${esc(t("sil.position"))}</legend>
        <div class="sil-presets" role="group" aria-label="${esc(t("sil.presets"))}">${presetBtns()}</div>
        <div class="sil-myspots" role="group" aria-label="${esc(t("sil.mySpots"))}">${spotBtns()}</div>
        <div class="sil-askspot" role="group" hidden><span>${esc(t("sil.spotAsk"))}</span>
          <div class="sil-addspot-btns"><button type="button" class="btn" data-spot-add="1">${esc(t("sil.spotSave"))}</button><button type="button" class="btn ghost" data-spot-once="1">${esc(t("sil.spotOnce"))}</button></div></div>
        <form class="sil-addspot" hidden>
          <label class="fld"><span>${esc(t("sil.spotName"))}</span><input id="sil-spot-name" type="text" maxlength="30" enterkeyhint="done" placeholder="${esc(t("sil.spotNamePh"))}"></label>
          <div class="sil-addspot-btns"><button type="submit" class="btn">${esc(t("sil.spotSave"))}</button><button type="button" class="btn ghost" data-spot-cancel="1">${esc(t("cancel"))}</button></div>
        </form>
        <div class="sil-row3">
          <label class="fld"><span>${esc(t("sil.lat"))}</span><input id="sil-lat" type="number" inputmode="decimal" step="0.0001" min="-90" max="90" value="${P.lat ?? ""}"></label>
          <label class="fld"><span>${esc(t("sil.lon"))}</span><input id="sil-lon" type="number" inputmode="decimal" step="0.0001" min="-180" max="180" value="${P.lon ?? ""}"></label>
          <label class="fld"><span>${esc(t("sil.eye"))}</span><input id="sil-eye" type="number" inputmode="decimal" step="0.1" min="0" max="500" value="${P.eye}"></label>
        </div>
        <label class="fld sil-paste"><span>${esc(t("sil.paste"))}</span><input id="sil-paste" type="text" inputmode="text" autocomplete="off" placeholder="37.5497, 127.0310"></label>
        <p class="muted tiny">${esc(t("sil.presetNote"))}</p>
      </fieldset>
    </section>
    <section class="card sil-find" aria-labelledby="sil-find-h">
      <div class="sil-find-head">
        <h3 class="card-h" id="sil-find-h">${esc(t("sil.find"))}</h3>
        <div class="seg sil-find-body" role="group" aria-label="${esc(t("sil.findBody"))}">
          <button type="button" data-fbody="sun">☀︎ ${esc(t("sil.sun"))}</button>
          <button type="button" data-fbody="moon">☾ ${esc(t("sil.moon"))}</button>
          <button type="button" data-fbody="both">${esc(t("sil.findBoth"))}</button>
        </div>
      </div>
      <p class="muted tiny sil-find-rule">${esc(t("sil.findRule"))}</p>
      <div class="sil-find-prog" hidden><progress max="100" value="0"></progress><span class="tiny muted"></span></div>
      <div class="sil-find-list" aria-live="polite"></div>
    </section>
    <section class="card sil-card">
      <div class="seg sil-viewsw" role="group" aria-label="${esc(t("v3.view"))}">
        <button type="button" data-view="sil" aria-pressed="true" class="on">${esc(t("v3.viewSil"))}</button>
        <button type="button" data-view="3d" aria-pressed="false">${esc(t("v3.view3d"))}</button>
        <button type="button" data-view="drone" aria-pressed="false">${esc(t("v3.viewDrone"))}</button>
      </div>
      <p class="sil-sum" aria-live="polite"></p>
      <p class="sil-inview muted"></p>
      <div class="sil-chart"></div>
      <div class="sil-3d" hidden></div>
      <div class="sil-time">
        <button type="button" class="icon-btn sil-play" aria-label="${esc(t("sil.play"))}"><span aria-hidden="true">▶</span></button>
        <input id="sil-t" type="range" min="0" max="1440" step="1" value="0" aria-label="${esc(t("sil.timeA11y"))}">
        <output class="sil-clock" for="sil-t">--:--</output>
        <button type="button" class="btn ghost sil-now">${esc(t("sil.now"))}</button>
      </div>
      <div class="sil-3d-ctl"></div>
      <dl class="sil-read"></dl>
      <div class="sil-opts">
        <div class="seg" role="group" aria-label="${esc(t("sil.zoom"))}">
          <button type="button" data-zoom="fit" aria-pressed="${P.zoom === "fit"}" class="${P.zoom === "fit" ? "on" : ""}">${esc(t("sil.zoomFit"))}</button>
          <button type="button" data-zoom="wide" aria-pressed="${P.zoom === "wide"}" class="${P.zoom === "wide" ? "on" : ""}">${esc(t("sil.zoomWide"))}</button>
        </div>
        <div class="sil-bld"><label class="sw"><input type="checkbox" id="sil-bld"${P.bld ? " checked" : ""}> <span>${esc(t("sil.buildings"))}</span></label>
          <span class="tiny muted sil-bld-note"${buildingSource() ? " hidden" : ""}>${esc(t("sil.bldPending"))}</span></div>
        <label class="fld"><span>${esc(t("sil.lens"))}</span><select id="sil-lens"><option value="0">${esc(t("sil.lensNone"))}</option>${LENSES.map((f) => `<option value="${f}"${f === P.lens ? " selected" : ""}>${f} mm</option>`).join("")}</select></label>
      </div>
      <div class="sil-notes muted tiny"></div>
    </section>`;

  const $ = (s) => body.querySelector(s);
  const chart = $(".sil-chart"), sumEl = $(".sil-sum"), inviewEl = $(".sil-inview"), findList = $(".sil-find-list"), findProg = $(".sil-find-prog"), range = $("#sil-t"), clock = $(".sil-clock"), readEl = $(".sil-read"), notesEl = $(".sil-notes"), playBtn = $(".sil-play"), nowBtn = $(".sil-now");

  /* ---- 계산 ---- */
  function compute() {
    const lm = LC().findLandmark(P.id);
    if (P.lat == null || P.lon == null || Math.abs(P.lat) > 90 || Math.abs(P.lon) > 180) return { err: "sil.badPos" };
    const dKm = S().distanceKm(P.lat, P.lon, lm.lat, lm.lon);
    if (dKm < 0.1) return { err: "sil.tooClose" };
    const pre = (PRESETS[P.id] || []).find(near);
    const groundM = terr?.prof && isFinite(terr.prof.groundM) ? terr.prof.groundM : pre ? pre.elevM : 0;
    const groundSrc = terr?.prof && isFinite(terr.prof.groundM) ? "terrain" : pre ? "preset" : "none";
    const sil = LC().silhouette(lm, { lat: P.lat, lon: P.lon, groundM, eyeM: P.eye }, { columns: 160 });
    const t0 = localToDate(P.date + "T00:00", TZ).getTime(), t1 = localToDate(addDays(P.date, 1) + "T00:00", TZ).getTime();
    const samples = samplePath(bodyFn(P.body, P.lat, P.lon, groundM + P.eye), t0, t1 - 60e3, 1); // 00:00–23:59
    const span = aboveSpan(samples, MIN_ALT);
    const ov = overlapWindows(sil, samples, { minAlt: MIN_ALT });
    // 구조물 뒤로 지나는 구간 (방위 범위 근처만 가림 계산)
    const [a0, a1] = sil.azRange;
    const occ = new Map();
    for (const s of samples) {
      if (s.alt <= MIN_ALT) continue;
      const az = unwrapAz(s.az, sil.bearingDeg), r = s.diamDeg / 2;
      if (az < a0 - r || az > a1 + r || s.alt - r > sil.altRange[1]) continue;
      occ.set(s.t, LC().occlusion(sil, { az: s.az, alt: s.alt, diamDeg: s.diamDeg }).state);
    }
    const behind = runs(samples, (s) => occ.get(s.t) && occ.get(s.t) !== "clear");
    // 「겹침」 = 상단 1/3 ~ 꼭대기 위 5° (겹치는 날짜와 같은 기준). 그 아래로만 지나가면 겹침으로 보지 않음 (HS 2026-11-28)
    const band = alignBand(sil);
    const good = runs(samples, (s) => s.alt > MIN_ALT && notSet(s) && !!bandHit(band, s.az, s.alt, s.diamDeg / 2));
    return { lm, sil, samples, span, ov, occ, behind, band, good, t0, t1, groundM, groundSrc, dKm };
  }

  const idxOf = (ms) => Math.max(0, Math.min(M.samples.length - 1, Math.round((ms - M.t0) / 60e3)));
  const sampleAt = (ms) => M.samples[idxOf(ms)];

  function windowFor() {
    const { sil, ov } = M;
    const hz = terr ? horizonAt(terr, sil.bearingDeg) : null;
    const focus = [];
    const c = ov.closest;
    // 「구조물 맞춤」: 가까이 지날 때만 궤적까지 담는다 (멀면 구조물이 너무 작아짐 → 「넓게」로)
    if (c && Math.abs(c.dAz) <= Math.max(4, 3 * sil.angularWidthDeg)) focus.push({ az: c.az, alt: c.alt, r: 0.6 });
    for (const w of M.good.slice(0, 1)) { const s = sampleAt(w.start), e = sampleAt(w.end); focus.push({ az: s.az, alt: s.alt, r: s.diamDeg }, { az: e.az, alt: e.alt, r: e.diamDeg }); }
    // 「겹치는 날짜」에서 고른 창은 꼭 화면에 담는다
    if (focusWin && focusWin.ymd === P.date && focusWin.body === P.body) {
      for (const tt of [focusWin.start, focusWin.end]) { const s = sampleAt(tt); if (s.alt > MIN_ALT) focus.push({ az: s.az, alt: s.alt, r: s.diamDeg }); }
    }
    return chooseWindow(sil, { mode: P.zoom, focus, aspect: H / W, horizonAlt: hz != null ? Math.min(hz, 0) : 0 });
  }

  /* ---- 정적 그림 ---- */
  let V = null;
  /** 해·달 원반이 지형(없으면 바다 지평선) 아래로 완전히 넘어가면 false — 그 뒤 궤적·시간 막대는 숨김 (HS 2026-11-28) */
  function notSet(s) {
    const r = (s.diamDeg || 0.53) / 2;
    const h = terr ? horizonAt(terr, s.az) : (M && isFinite(M.dip) ? M.dip : null);
    return h == null || s.alt + r > h;
  }
  function drawStatic() {
    const { sil, samples, lm } = M;
    V = makeView({ ...windowFor(), W, H });
    const k = V.k;
    const parts = [];
    const night = P.body === "moon";
    parts.push(`<defs><linearGradient id="sil-sky" x1="0" y1="0" x2="0" y2="1">${night
      ? `<stop offset="0" stop-color="#0b1430"/><stop offset=".75" stop-color="#1f3264"/><stop offset="1" stop-color="#3b4f86"/>`
      : `<stop offset="0" stop-color="#4f86d9"/><stop offset=".7" stop-color="#9cc3f0"/><stop offset="1" stop-color="#f3d6b4"/>`}</linearGradient>
      <radialGradient id="sil-sun"><stop offset="0" stop-color="#fff6d8"/><stop offset=".7" stop-color="#ffd36a"/><stop offset="1" stop-color="#f5a524"/></radialGradient>
      <clipPath id="sil-clip"><rect width="${W}" height="${H}"/></clipPath></defs>`);
    parts.push(`<g clip-path="url(#sil-clip)"><rect width="${W}" height="${H}" fill="url(#sil-sky)"/>`);
    // 격자: 방위·고도 눈금 간격
    const stepDeg = niceStep((2 * V.azHalf) / 5);
    const g = [];
    for (let a = Math.ceil((V.azC - V.azHalf) / stepDeg) * stepDeg; a <= V.azC + V.azHalf; a += stepDeg) {
      const x = V.x(a); g.push(`<line x1="${f1(x)}" x2="${f1(x)}" y1="0" y2="${H}" class="sil-grid"/>`);
      if (x > 40 && x < W - 40) g.push(`<text x="${f1(x)}" y="${H - 12}" text-anchor="middle" class="sil-ax">${fmtDeg(((a % 360) + 360) % 360, stepDeg)}°</text>`);
    }
    for (let h = Math.ceil(V.altMin / stepDeg) * stepDeg; h <= V.altMax; h += stepDeg) {
      if (Math.abs(h) < 1e-9) continue;
      const y = V.y(h); g.push(`<line x1="0" x2="${W}" y1="${f1(y)}" y2="${f1(y)}" class="sil-grid"/><text x="10" y="${f1(y - 8)}" class="sil-ax">${fmtDeg(h, stepDeg)}°</text>`);
    }
    parts.push(g.join(""));
    parts.push(`<g class="sil-body"></g>`);
    // 땅(0° 아래) 또는 지형 지평선
    // 지형 자료가 없으면 해수면 수평선(내림각 dip, 지상 굴절 k=0.13)을 땅 경계로
    const Hm = Math.max(0, M.groundM + P.eye), Rp = 6371008.8 / (1 - 0.13);
    const dip = -Math.acos(Rp / (Rp + Hm)) * 180 / Math.PI;
    M.dip = dip;
    const y0 = V.y(terr ? 0 : dip);
    if (terr) {
      const n = 240, pts = [];
      for (let i = 0; i <= n; i++) { const az = V.azC - V.azHalf + (2 * V.azHalf) * i / n; const h = horizonAt(terr, az); pts.push(`${f1(V.x(az))},${f1(V.y(h ?? 0))}`); }
      parts.push(`<polygon points="0,${H} ${pts.join(" ")} ${W},${H}" class="sil-terrain ${night ? "night" : "day"}"/>`);
      parts.push(`<polyline points="${pts.join(" ")}" class="sil-ridge ${night ? "night" : "day"}"/>`); // 능선이 하늘과 구분되게
    } else parts.push(`<rect x="0" y="${f1(y0)}" width="${W}" height="${f1(Math.max(0, H - y0))}" class="sil-ground"/>`);
    parts.push(`<line x1="0" x2="${W}" y1="${f1(y0)}" y2="${f1(y0)}" class="sil-hz"/>`);
    // 구조물
    const d = sil.polygons.map((poly) => "M" + poly.map(([az, alt]) => `${f1(V.x(az))} ${f1(V.y(alt))}`).join("L") + "Z").join("");
    if (P.bld && M.bldPolys?.length) parts.push(`<path d="${M.bldPolys.map((poly) => "M" + poly.map(([az, alt]) => `${f1(V.x(az))} ${f1(V.y(alt))}`).join("L") + "Z").join("")}" class="sil-bldg"/>`);
    parts.push(`<path d="${d}" class="sil-lm"/>`);
    // 궤적 (점선) + 정시 눈금
    const segs = pathSegments(samples, V, MIN_ALT, { strict: true, visible: notSet }); // 화면 안 구간만
    parts.push(segs.map((s) => `<polyline points="${s.map((p) => p.map(f1).join(",")).join(" ")}" class="sil-path ${P.body}"/>`).join(""));
    const lmin = (ms) => { const s = dateToLocal(new Date(ms), TZ); return +s.slice(11, 13) * 60 + +s.slice(14, 16); };
    let lastX = -1e9, lastY = -1e9;
    for (const tk of hourTicks(samples, lmin, MIN_ALT)) {
      if (!V.inside(tk.az, tk.alt)) continue;
      const x = V.x(tk.az), y = V.y(tk.alt);
      parts.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="7" class="sil-tick ${P.body}"/>`);
      if (Math.hypot(x - lastX, y - lastY) > 70) {
        const lx = Math.min(W - 30, Math.max(30, x)), ly = y - 18 < 34 ? y + 44 : y - 18;
        parts.push(`<text x="${f1(lx)}" y="${f1(ly)}" text-anchor="middle" class="sil-hl">${tk.hour}</text>`);
        lastX = x; lastY = y;
      }
    }
    // 렌즈 화각 틀 (구조물 가운데)
    parts.push(`<g class="sil-dyn"></g><g class="sil-lensg"></g></g>`); // 화각 틀·바깥 어둡게는 맨 위
    const title = t("sil.chartA11y", { lm: lmName(lm), body: t("sil." + P.body), date: P.date });
    chart.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="sil-svg-t" preserveAspectRatio="xMidYMid meet"><title id="sil-svg-t">${esc(title)}</title>${parts.join("")}</svg>`;
    drawLens();
  }

  /* ---- 렌즈 화각 틀: 끌어서 상하좌우 이동, 틀 밖은 70% 검정 (HS 2026-11-28) ---- */
  let lensOff = { az: 0, alt: 0 }; // 기본 위치(구조물 중심)에서 옮긴 각도
  function lensGeom() {
    if (!P.lens || !M || !V) return null;
    const sil = M.sil, fov = lensFov(P.lens), k = V.k;
    const cAlt0 = (sil.altRange[0] + sil.altRange[1]) / 2;
    const w = fov.h * k, h = fov.v * k;
    let cx = V.x(sil.bearingDeg + lensOff.az), cy = V.y(cAlt0 + lensOff.alt);
    // 틀 중심은 차트 안에 머물게
    const cx2 = Math.min(W, Math.max(0, cx)), cy2 = Math.min(H, Math.max(0, cy));
    if (cx2 !== cx) lensOff.az += (cx2 - cx) / k;
    if (cy2 !== cy) lensOff.alt -= (cy2 - cy) / k;
    return { x: cx2 - w / 2, y: cy2 - h / 2, w, h };
  }
  function drawLens() {
    const g = chart.querySelector(".sil-lensg"); if (!g) return;
    const L = lensGeom();
    if (!L) { g.innerHTML = ""; return; }
    const { x, y, w, h } = L;
    const mask = `M0 0H${W}V${H}H0Z M${f1(x)} ${f1(y)}h${f1(w)}v${f1(h)}h${f1(-w)}Z`;
    const ty = Math.max(40, y + 36), tx = Math.max(16, x + 12);
    g.innerHTML = `<path d="${mask}" fill-rule="evenodd" class="sil-lens-shade"/>
      <rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" class="sil-lens"/>
      <text x="${f1(Math.min(tx, W - 160))}" y="${f1(Math.min(ty, H - 50))}" class="sil-lens-t">${P.lens} mm</text>
      <rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" class="sil-lens-hit" aria-label="${esc(t("sil.lensDrag"))}"/>`;
  }
  let drag = null;
  chart.addEventListener("pointerdown", (e) => {
    if (!e.target.closest || !e.target.closest(".sil-lens-hit")) return;
    const svg = chart.querySelector("svg"); if (!svg || !V) return;
    e.preventDefault();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, az: lensOff.az, alt: lensOff.alt, scale: W / svg.getBoundingClientRect().width };
    try { svg.setPointerCapture(e.pointerId); } catch {}
  });
  chart.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    const dx = (e.clientX - drag.x) * drag.scale / V.k, dy = (e.clientY - drag.y) * drag.scale / V.k;
    lensOff = { az: drag.az + dx, alt: drag.alt - dy };
    drawLens();
  });
  const endDrag = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
  chart.addEventListener("pointerup", endDrag);
  chart.addEventListener("pointercancel", endDrag);
  // iOS Safari: SVG 안 요소의 touch-action 이 무시될 수 있어 틀 위 터치는 스크롤 막기
  chart.addEventListener("touchstart", (e) => { if (e.target.closest && e.target.closest(".sil-lens-hit")) e.preventDefault(); }, { passive: false });
  chart.addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });

  /* ---- 시각마다 바뀌는 부분 ---- */
  function drawDynamic() {
    const s = sampleAt(tMs);
    const dyn = chart.querySelector(".sil-dyn");
    range.value = String(Math.round((tMs - M.t0) / 60e3));
    const tm = hm(s.t);
    clock.textContent = tm; range.setAttribute("aria-valuetext", tm);
    const up = s.alt > MIN_ALT;
    const r = s.diamDeg / 2;
    let state = "clear";
    if (up) {
      const occL = M.occ.get(s.t) || "clear";
      const hz = horizonState(s.alt, r, terr ? horizonAt(terr, s.az) : M.dip);
      state = worstState(occL, hz);
    }
    // 원반은 땅·지형·구조물 「뒤」(.sil-body), 가림 색 테두리는 맨 위(.sil-dyn)
    const bodyG = chart.querySelector(".sil-body");
    if (dyn && bodyG) {
      let back = "", front = "";
      if (up && V.inside(s.az, s.alt, r * 2)) {
        const x = V.x(s.az), y = V.y(s.alt), R = Math.max(r * V.k, 1.5), sw = Math.max(2.5, Math.min(6, R * 0.12));
        const tr = `transform="translate(${f1(x)} ${f1(y)})"`;
        const ring = `<g ${tr}><circle r="${f1(R + sw / 2)}" class="sil-ring ${state}" stroke-width="${f1(sw)}"/>${R < 14 ? `<circle r="${f1(R + 18)}" class="sil-ring ${state} far"/>` : ""}</g>`;
        if (P.body === "moon") {
          const rot = phaseRotation(s.brightLimb, s.parallactic), lit = moonLitPath(R, s.illum);
          if (s.illum >= 0.97) { back = `<g ${tr}><path d="${lit}" transform="rotate(${f1(rot)})" class="sil-moon-lit"/></g>`; front = ring; }
          else {
            // 보름달이 아니면 둥근 윤곽선 없이 밝은 부분만, 가림 색은 그 모양의 테두리로 (HS 2026-11-28)
            back = `<g ${tr}><path d="${lit}" transform="rotate(${f1(rot)})" class="sil-moon-lit"/></g>`;
            front = `<g ${tr}><path d="${lit}" transform="rotate(${f1(rot)})" class="sil-ring ${state}" stroke-width="${f1(Math.max(2, sw * 0.6))}" stroke-linejoin="round"/></g>`;
          }
        } else { back = `<g ${tr}><circle r="${f1(R)}" fill="url(#sil-sun)" class="sil-sun"/></g>`; front = ring; }
      } else if (up) {
        // 창 밖: 가장자리에 방향 표시(작은 원 + 화살촉)
        const x = V.x(s.az), y = V.y(s.alt), cx = Math.min(W - 34, Math.max(34, x)), cy = Math.min(H - 34, Math.max(34, y));
        const ang = Math.atan2(y - cy, x - cx) * 180 / Math.PI;
        front = `<g transform="translate(${f1(cx)} ${f1(cy)})"><circle r="16" class="sil-off ${P.body}"/><circle r="16" class="sil-ring ${state}" stroke-width="3"/>
          <path d="M22 -9L34 0L22 9Z" transform="rotate(${f1(ang)})" class="sil-off-arr"/></g>`;
      }
      bodyG.innerHTML = back; dyn.innerHTML = front;
    }
    // 읽기 값
    const { sil } = M;
    const rows = [
      [t("sil.az"), up ? `${fix(((s.az % 360) + 360) % 360)}°` : "–"],
      [t("sil.alt"), up ? `${fix(s.alt)}°` : t("sil.below")],
    ];
    if (P.body === "moon") rows.push([t("sil.phase"), `${t(moonPhaseName(s.phase))} · ${t("sil.illum", { v: Math.round(s.illum * 100) })}`]);
    rows.push([t("sil.state"), up ? `<span class="sil-st ${state}">${esc(t("sil.state." + state))}</span>` : "–"]);
    rows.push([t("sil.dist"), M.dKm < 1 ? `${Math.round(M.dKm * 1000)} m` : `${fix(M.dKm, 2)} km`]);
    rows.push([t("sil.lmHeight"), `${fix(sil.angularHeightDeg, 2)}°`]);
    const ratio = sil.angularHeightDeg > 0 ? s.diamDeg / sil.angularHeightDeg : null;
    rows.push([t("sil.ratio"), ratio != null ? `${t("sil." + P.body)} ${t("sil.ratioV", { v: ratio < 0.1 ? ratio.toFixed(3) : ratio.toFixed(2) })}` : "–"]);
    readEl.innerHTML = rows.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${b.startsWith("<span") ? b : esc(b)}</dd></div>`).join("");
    v3?.draw();
  }

  function summaryText() {
    const { ov, span, good } = M;
    if (!span) return t("sil.sumDown." + P.body);
    if (good.length) {
      const w = good[0];
      return t("sil.sumPass." + P.body, { when: span2(w) }) + (good.length > 1 ? t("sil.sumMore", { n: good.length - 1 }) : "");
    }
    const c = ov.closest;
    return t("sil.sumNone", { time: c ? hm(c.t) : "–", d: c ? fix(Math.abs(c.dAz)) : "–" });
  }

  function notes() {
    const n = [];
    n.push(M.groundSrc === "none" ? t("sil.groundNone") : t("sil.ground", { m: Math.round(M.groundM), src: t(M.groundSrc === "terrain" ? "sil.groundTerrain" : "sil.groundPreset") }));
    if (terrState === "loading") n.push(t("sil.terrainLoading"));
    else if (terr) n.push(t("sil.terrainNote"));
    else n.push(t("sil.terrainNone"));
    n.push(t("sil.legendPath"));
    n.push(t("sil.note"));
    let html = n.map((x) => `<p>${esc(x)}</p>`).join("");
    const attr = terr?.src?.attribution;
    if (attr) html += `<p class="sil-attr">${typeof attr === "string" ? esc(attr) : esc(String(attr.text || attr))}</p>`;
    notesEl.innerHTML = html;
  }

  /* ---- 전체 다시 계산 ---- */
  function refresh({ keepTime = false } = {}) {
    stop();
    if (!keepTime) lensOff = { az: 0, alt: 0 };
    savePrefs(P);
    let res;
    try { res = compute(); } catch (e) { console.warn(e); res = { err: "error.render" }; }
    if (res.err) { M = null; chart.innerHTML = ""; readEl.innerHTML = ""; inviewEl.textContent = ""; sumEl.textContent = t(res.err); notesEl.innerHTML = ""; startFinder(); return; }
    M = res;
    drawStatic(); // 창(V) 먼저 → 화면 안 구간
    M.inView = viewWindows(M.samples, V, MIN_ALT, notSet);
    // 슬라이더 범위: 화면 안 구간 (한 번도 안 들어오면 지평선 −2° 위 구간, 그것도 없으면 하루 전체)
    // 화면 안 구간이 없으면 지평선 위(능선 뒤로 진 뒤 제외) 구간, 그것도 없으면 하루 전체
    const vis = runs(M.samples, (s) => s.alt > MIN_ALT && notSet(s));
    const [a, b] = M.inView.length ? [M.inView[0].start, M.inView[M.inView.length - 1].end] : vis.length ? [vis[0].start, vis[vis.length - 1].end] : M.span || [M.t0, M.t1 - 60e3];
    M.range = [a, b];
    range.min = String(Math.round((a - M.t0) / 60e3)); range.max = String(Math.round((b - M.t0) / 60e3));
    range.disabled = !M.span || a === b; playBtn.disabled = range.disabled;
    const isToday = P.date === todayYmd(), nowMs = Math.floor(Date.now() / 60e3) * 60e3;
    nowBtn.hidden = !(isToday && nowMs >= a && nowMs <= b);
    if (!keepTime || tMs == null || tMs < a || tMs > b) {
      // 처음 시각: 겹치는 순간 → (오늘이면) 지금 → 가장 가까운 때
      const now = Date.now(), mid = (w) => Math.round((w.start + w.end) / 2 / 60e3) * 60e3;
      if (M.good.length) tMs = mid(M.good[0]);
      else if (isToday && now >= a && now <= b) tMs = Math.floor(now / 60e3) * 60e3;
      else if (M.ov.closest) tMs = M.ov.closest.t;
      else tMs = a;
    }
    tMs = Math.min(b, Math.max(a, M.t0 + idxOf(tMs) * 60e3));
    drawDynamic();
    sumEl.textContent = summaryText();
    inviewEl.textContent = M.inView.length ? t("sil.inView", { when: M.inView.map(span2).join(", ") }) : t("sil.inViewNone");
    notes();
    maybeTerrain();
    maybeBuildings();
    startFinder();
    v3?.refresh();
  }

  /* ---- 주변 건물 (buildingSource 가 생기면; 지금은 자료 준비 중) ---- */
  let bldKey = "", bldList = null;
  function maybeBuildings() {
    if (!M) return;
    if (!P.bld || !buildingSource()) { M.bldPolys = null; return; }
    const key = `${P.lat},${P.lon}`;
    const apply = () => { if (M && bldList) { M.bldPolys = buildingPolygons(bldList, { lat: P.lat, lon: P.lon, zM: M.groundM + P.eye }, M.sil.bearingDeg); } };
    if (key === bldKey) { if (bldList && !M.bldPolys) { apply(); drawStatic(); drawDynamic(); } return; }
    bldKey = key; bldList = null;
    buildingsNear(P.lat, P.lon, 3).then((a) => { if (key !== bldKey || !root.isConnected) return; bldList = a || []; apply(); if (M) { drawStatic(); drawDynamic(); } });
  }

  /* ---- 보기 전환: 실루엣 | 3D 풍경 | 드론 (3D 모듈·three.js 는 처음 열 때만 불러옴) ---- */
  let view = "sil", v3 = null, v3Loading = null;
  const v3El = $(".sil-3d");
  const host = {
    obs: () => ({ lat: P.lat, lon: P.lon, eye: P.eye, groundM: M?.groundM ?? 0 }),
    landmark: () => M?.lm || null,
    lens: () => P.lens,
    body: () => P.body,
    time: () => tMs,
    bodyAt: (ms) => (M ? sampleAt(ms) : null),
    sunAt: (ms) => { const s = sunPos(new Date(ms), P.lat, P.lon); return { az: s.az, alt: s.altApparent ?? s.alt }; },
    samples: () => M?.samples || [],
    hourOf: (ms) => { const s = dateToLocal(new Date(ms), TZ); return s.slice(14, 16) === "00" ? +s.slice(11, 13) : null; },
    terrain: () => (G.TerrainCore && typeof G.TerrainCore.terrariumSource === "function" ? G.TerrainCore : null),
    lc: () => LC(),
    buildings: () => P.bld,
    onPlayStop: () => stop(),
    controlsSlot: () => $(".sil-3d-ctl"),
  };
  async function setView(v) {
    view = v;
    body.querySelectorAll("[data-view]").forEach((x) => { const on = x.dataset.view === v; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
    const is3 = v !== "sil";
    chart.hidden = is3; v3El.hidden = !is3;
    const zs = body.querySelector(".sil-opts .seg"); if (zs) zs.hidden = is3; // 맞춤·넓게 는 실루엣 전용
    if (!is3) { v3?.dispose(); v3 = null; v3El.innerHTML = ""; return; }
    const mode = v === "drone" ? "drone" : "ground";
    if (v3) { v3.setMode(mode); return; }
    if (v3Loading) return;
    v3El.innerHTML = `<div class="v3-msg static"><div class="spin" aria-hidden="true"></div><span>${esc(t("v3.loading"))}</span></div>`;
    v3Loading = import("./view3d.js").then((mod) => {
      if (view === "sil" || !root.isConnected) return;
      v3 = mod.createView3d(v3El, host, view === "drone" ? "drone" : "ground");
    }).catch((e) => { console.warn(e); v3El.innerHTML = `<p class="muted">${esc(t("v3.noThree"))}</p>`; })
      .finally(() => { v3Loading = null; });
  }

  /* ---- 겹치는 날짜 찾기 (앞으로 12개월, 조각 실행·취소·캐시) ---- */
  const F = { body: null, key: "", gen: 0, timer: 0, rows: [], all: false, open: new Set() };
  const fBody = () => F.body || P.body;
  const keyFor = (b) => scanKey({ id: P.id, lat: P.lat, lon: P.lon, eye: P.eye, groundM: M.groundM, terrain: !!terr, body: b, from: todayYmd() });
  function finderSeg() {
    body.querySelectorAll("[data-fbody]").forEach((x) => { const on = x.dataset.fbody === fBody(); x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
  }
  function cancelFinder() { F.gen++; clearTimeout(F.timer); F.key = ""; findProg.hidden = true; }
  function startFinder() {
    finderSeg();
    if (!M) { cancelFinder(); findList.innerHTML = ""; return; }
    if (terrState === "loading") { // 지형이 오면 결과가 바뀌므로 기다린다
      cancelFinder(); findProg.hidden = false; findProg.querySelector("progress").removeAttribute("value");
      findProg.querySelector("span").textContent = t("sil.terrainLoading"); findList.innerHTML = ""; return;
    }
    const bodies = fBody() === "both" ? ["sun", "moon"] : [fBody()];
    const keys = bodies.map(keyFor), key = keys.join("+");
    if (key === F.key) { markActive(); return; } // 이미 계산 중이거나 끝남
    cancelFinder(); F.key = key; F.all = false; F.open.clear();
    const gen = F.gen, sil = M.sil, groundM = M.groundM, tr = terr, lat = P.lat, lon = P.lon, eye = P.eye;
    const t0 = localToDate(todayYmd() + "T00:00", TZ).getTime(), t1 = t0 + FIND_DAYS * 864e5;
    const todo = bodies.map((b, i) => [b, keys[i]]).filter(([, k]) => !findCache.has(k));
    let i = 0, sc = null;
    const prog = findProg.querySelector("progress"), progT = findProg.querySelector("span");
    const tick = () => {
      if (gen !== F.gen || !root.isConnected) return;
      while (i < todo.length) {
        const [b, k] = todo[i];
        if (!sc) sc = createScan({ sil, pos: bodyFn(b, lat, lon, groundM + eye), t0, t1, horizon: tr ? (az) => horizonAt(tr, az) : null });
        if (!sc.step(12)) {
          const pc = Math.round((i + sc.progress()) / todo.length * 100);
          findProg.hidden = false; prog.value = pc; progT.textContent = t("sil.findProg", { v: pc });
          F.timer = setTimeout(tick, 0); return;
        }
        findCache.set(k, sc.result().map((w) => ({ ...w, body: b })));
        i++; sc = null;
      }
      findProg.hidden = true;
      F.rows = bodies.flatMap((b, j) => findCache.get(keys[j])).sort((x, y) => x.start - y.start);
      renderFinder();
    };
    if (todo.length) { findList.innerHTML = ""; findProg.hidden = false; prog.value = 0; progT.textContent = t("sil.findProg", { v: 0 }); F.timer = setTimeout(tick, 30); }
    else tick();
  }
  const dfmt = (ms) => {
    const sameYear = dateToLocal(new Date(ms), TZ).slice(0, 4) === todayYmd().slice(0, 4);
    return new Intl.DateTimeFormat(locale(), { timeZone: TZ, month: "short", day: "numeric", weekday: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(new Date(ms));
  };
  function rowHtml(w, i, both) {
    const ymd = dateToLocal(new Date(w.start), TZ).slice(0, 10);
    const tags = [t("sil.where." + w.where), t("sil.minAlt", { v: fix(w.minAlt) })];
    const mid = new Date(w.mid);
    if (w.body === "moon") {
      const m = bodyFn("moon", P.lat, P.lon, (M?.groundM || 0) + P.eye)(mid);
      const sa = sunPos(mid, P.lat, P.lon);
      tags.push(`${t(moonPhaseName(m.phase))} ${Math.round(m.illum * 100)}%`, t("sil.sky." + skyState(sa.altApparent ?? sa.alt)));
    } else tags.push(t(w.rising ? "sil.sunRiseSide" : "sil.sunSetSide"));
    const on = ymd === P.date && w.body === P.body;
    return `<li><button type="button" class="sil-fr${on ? " on" : ""}" data-fi="${i}" data-ymd="${ymd}" data-b="${w.body}">
      <span class="sil-fr-d">${both ? `<span aria-hidden="true">${w.body === "sun" ? "☀︎" : "☾"}</span> ` : ""}${esc(dfmt(w.start))}</span>
      <span class="sil-fr-t">${esc(span2(w))}</span>
      <span class="sil-fr-x">${tags.map(esc).join(" · ")}</span></button></li>`;
  }
  function renderFinder() {
    const rows = F.rows.map((w, i) => ({ ...w, i, ymd: dateToLocal(new Date(w.start), TZ).slice(0, 10) }));
    if (!rows.length) {
      findList.innerHTML = `<p class="sil-find-empty">${esc(t("sil.findNone"))}</p><p class="muted tiny">${esc(t("sil.findNoneHint"))}</p>`;
      return;
    }
    const both = fBody() === "both";
    const groups = groupDays(rows, addDays);
    let shown = 0, covered = 0, html = "";
    for (const g of groups) {
      if (!F.all && shown >= FIND_SHOW) break;
      const days = new Set(g.map((r) => r.ymd)).size;
      // 4줄 넘는 연속 묶음은 첫 줄·마지막 줄만, 가운데는 펼치기 버튼
      const gk = g[0].i, fold = g.length > 3 && !F.open.has(gk);
      const inner = fold
        ? rowHtml(g[0], g[0].i, both) + `<li><button type="button" class="sil-fg-more" data-fg="${gk}" aria-expanded="false">${esc(t("sil.findMid", { n: g.length - 2 }))}</button></li>` + rowHtml(g[g.length - 1], g[g.length - 1].i, both)
        : g.map((r) => rowHtml(r, r.i, both)).join("");
      html += `<li class="sil-fg">${days > 1 ? `<span class="sil-fg-h tiny muted">${esc(t("sil.findRun", { n: days }))}</span>` : ""}<ul>${inner}</ul></li>`;
      shown += fold ? 2 : g.length; covered += g.length;
    }
    const more = rows.length - covered;
    findList.innerHTML = `<p class="tiny muted sil-find-n">${esc(t("sil.findCount", { n: rows.length }))}</p><ul class="sil-find-ul">${html}</ul>` +
      (more > 0 ? `<button type="button" class="btn ghost sil-find-more">${esc(t("sil.findMore", { n: more }))}</button>` : "");
  }
  function markActive() {
    findList.querySelectorAll(".sil-fr").forEach((x) => x.classList.toggle("on", x.dataset.ymd === P.date && x.dataset.b === P.body));
  }
  function pickRow(w) {
    stop();
    const ymd = dateToLocal(new Date(w.start), TZ).slice(0, 10);
    focusWin = { ymd, body: w.body, start: w.start, end: w.end };
    if (P.body !== w.body) { P.body = w.body; const bb = body.querySelector(`[data-body="${w.body}"]`); if (bb) segOn(bb, "body"); }
    P.date = ymd; $("#sil-date").value = ymd;
    refresh();
    if (M) { tMs = Math.min(M.range[1], Math.max(M.range[0], w.mid)); drawDynamic(); }
    markActive();
    body.querySelector(".sil-card")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  function maybeTerrain() {
    if (!TC() || P.lat == null || P.lon == null) { terrState = "none"; return; }
    const key = `${P.lat},${P.lon},${P.eye}`;
    if (key === terrKey) return;
    terrKey = key; terr = null; terrState = "loading"; notes();
    const p = loadTerrain(P.lat, P.lon, P.eye);
    if (!p) { terrState = "none"; return; }
    p.then((r) => {
      if (!root.isConnected || key !== terrKey) return;
      terr = r; terrState = r ? "ok" : "fail";
      refresh({ keepTime: true });
    });
  }

  /* ---- 재생 ---- */
  function stop() {
    playing = false; cancelAnimationFrame(raf);
    playBtn.innerHTML = `<span aria-hidden="true">▶</span>`; playBtn.setAttribute("aria-label", t("sil.play"));
  }
  function play() {
    if (!M?.span || !M.range) return;
    const [a, b] = M.range;
    if (tMs >= b) tMs = a;
    playing = true; lastTs = 0;
    playBtn.innerHTML = `<span aria-hidden="true">❚❚</span>`; playBtn.setAttribute("aria-label", t("sil.pause"));
    const speed = Math.max(20 / 3, (b - a) / 60e3 / 42); // 분/초 — 전체를 약 42초에 (HS 요청: 3배 느리게)
    let acc = 0;
    const step = (ts) => {
      if (!playing || !root.isConnected) return;
      if (lastTs) acc += (ts - lastTs) / 1000 * speed;
      lastTs = ts;
      const n = Math.floor(acc);
      if (n > 0) { acc -= n; tMs = Math.min(b, tMs + n * 60e3); drawDynamic(); }
      if (tMs >= b) { stop(); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  /* ---- 이벤트 ---- */
  $("#sil-lm").addEventListener("change", (e) => {
    P.id = e.target.value; P.preset = 0;
    const p = (PRESETS[P.id] || [])[0];
    if (p) { P.lat = p.lat; P.lon = p.lon; $("#sil-lat").value = p.lat; $("#sil-lon").value = p.lon; }
    $(".sil-presets").innerHTML = presetBtns();
    refresh();
  });
  $("#sil-date").addEventListener("change", (e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { P.date = e.target.value; refresh(); } });
  body.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.view) { if (b.dataset.view !== view) setView(b.dataset.view); }
    // 위 해/달을 바꾸면 아래 「겹치는 날짜」 고르기도 따라감(두 곳이 따로 놀던 것, 12-15 가상 시험). 아래에서 「둘 다」를 고른 건 그대로
    else if (b.dataset.body) { P.body = b.dataset.body; segOn(b, "body"); if (F.body && F.body !== "both") F.body = null; refresh(); finderSeg(); }
    else if (b.dataset.zoom) { P.zoom = b.dataset.zoom; segOn(b, "zoom"); refresh({ keepTime: true }); }
    else if (b.dataset.preset != null) {
      const p = PRESETS[P.id][+b.dataset.preset]; if (!p) return;
      P.preset = +b.dataset.preset; P.lat = p.lat; P.lon = p.lon; $("#sil-lat").value = p.lat; $("#sil-lon").value = p.lon;
      $(".sil-askspot").hidden = true; $(".sil-addspot").hidden = true;
      $(".sil-presets").innerHTML = presetBtns(); refresh({ keepTime: true });
    } else if (b.dataset.spot != null) {
      const p = spots[+b.dataset.spot]; if (!p) return;
      P.lat = p.lat; P.lon = p.lon; if (isFinite(p.eye)) P.eye = p.eye;
      $("#sil-lat").value = p.lat; $("#sil-lon").value = p.lon; $("#sil-eye").value = P.eye;
      $(".sil-askspot").hidden = true; $(".sil-addspot").hidden = true;
      repaintSpots(); refresh({ keepTime: true });
    } else if (b.dataset.spotDel != null) {
      const p = spots[+b.dataset.spotDel]; if (!p) return;
      const idx = +b.dataset.spotDel;
      // 앱 대화창(배경 30%)으로 — 브라우저 기본 confirm 대신
      actionSheet(t("sil.spotDelQ", { name: p.name }), [{ label: t("sil.spotDel", { name: p.name }), value: true, danger: true }], t("cancel")).then((ok) => {
        if (!ok) return; spots.splice(idx, 1); saveSpots(spots); repaintSpots();
      });
    } else if (b.dataset.spotAdd) {
      if (P.lat == null || P.lon == null) { sumEl.textContent = t("sil.badPos"); return; }
      $(".sil-askspot").hidden = true;
      const f = $(".sil-addspot"); f.hidden = false; const inp = $("#sil-spot-name"); inp.value = ""; inp.focus();
    } else if (b.dataset.spotCancel || b.dataset.spotOnce) { $(".sil-addspot").hidden = true; $(".sil-askspot").hidden = true; }
    else if (b.dataset.fbody) { F.body = b.dataset.fbody; startFinder(); }
    else if (b.dataset.fi != null) { const w = F.rows[+b.dataset.fi]; if (w) pickRow(w); }
    else if (b.dataset.fg != null) { F.open.add(+b.dataset.fg); renderFinder(); }
    else if (b.classList.contains("sil-find-more")) { F.all = true; renderFinder(); }
    else if (b === playBtn) { playing ? stop() : play(); }
    else if (b === nowBtn) { stop(); const now = Math.floor(Date.now() / 60e3) * 60e3; if (M && now >= M.range[0] && now <= M.range[1]) { tMs = now; drawDynamic(); } }
  });
  const segOn = (b, k) => b.parentElement.querySelectorAll(`[data-${k}]`).forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
  const onPos = () => {
    const la = parseFloat($("#sil-lat").value), lo = parseFloat($("#sil-lon").value), ey = parseFloat($("#sil-eye").value);
    P.lat = isFinite(la) ? la : null; P.lon = isFinite(lo) ? lo : null; P.eye = isFinite(ey) && ey >= 0 && ey <= 500 ? ey : 1.6;
    repaintSpots();
    // 직접 넣은 좌표면 저장할지 묻는다 (한 번만 쓸 수도 있으니 자동 저장 안 함)
    const known = P.lat == null || spots.some(near) || (PRESETS[P.id] || []).some(near);
    $(".sil-askspot").hidden = known; if (known) $(".sil-addspot").hidden = true;
    refresh({ keepTime: true });
  };
  for (const id of ["#sil-lat", "#sil-lon", "#sil-eye"]) $(id).addEventListener("change", onPos);
  function repaintSpots() { $(".sil-presets").innerHTML = presetBtns(); $(".sil-myspots").innerHTML = spotBtns(); }
  $(".sil-addspot").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("#sil-spot-name").value.trim().slice(0, 30) || `${fix(P.lat, 4)}, ${fix(P.lon, 4)}`;
    if (P.lat == null || P.lon == null) return;
    spots = [{ name, lat: +P.lat, lon: +P.lon, eye: P.eye, at: Date.now() }, ...spots.filter((x) => !near(x))].slice(0, SPOTS_MAX);
    saveSpots(spots); $(".sil-addspot").hidden = true; repaintSpots();
  });
  $("#sil-paste").addEventListener("change", (e) => {
    const p = parseLatLon(e.target.value); if (!p) { e.target.setCustomValidity(t("sil.pasteBad")); e.target.reportValidity(); return; }
    e.target.setCustomValidity(""); e.target.value = "";
    $("#sil-lat").value = p.lat; $("#sil-lon").value = p.lon; onPos();
  });
  $("#sil-lens").addEventListener("change", (e) => { P.lens = +e.target.value || 0; savePrefs(P); if (M) drawLens(); v3?.draw(); });
  $("#sil-bld").addEventListener("change", (e) => { P.bld = !!e.target.checked; savePrefs(P); bldKey = ""; if (M) { maybeBuildings(); drawStatic(); drawDynamic(); } v3?.buildingsChanged(); });
  range.addEventListener("input", () => { if (!M) return; stop(); tMs = M.t0 + (+range.value) * 60e3; drawDynamic(); });

  refresh();
}

/* ---------- 작은 도우미 ---------- */
const f1 = (v) => (Math.round(v * 10) / 10).toString();
function niceStep(raw) {
  const c = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30];
  return c.find((x) => x >= raw) || 30;
}
const fmtDeg = (v, step) => (step < 1 ? (Math.round(v * 10) / 10).toFixed(1) : String(Math.round(v)));
export const _test = { PRESETS, wrap180 };
