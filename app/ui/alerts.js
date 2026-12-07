/* 날씨 화면 · 기상특보 띠 + 태풍 카드 + 누르면 자세히 (HS 12-08). 값은 기상청 발표 그대로, 출처 「기상청」. */
import { peekAlerts } from "../alerts.js";
import { t, lang } from "../i18n.js";
import { esc } from "./dom.js";
import { dateToLocal, dist } from "../format.js";
import { REGIONS_KR } from "../data/regions-kr.js";

const PROV_EN = Object.fromEntries(REGIONS_KR.map((r) => [r.prov_ko, r.prov_en]));
const provName = (p) => (lang() === "ko" ? p : PROV_EN[p] || p);
/** 특보 이름: 한국어는 기상청 원문 그대로(예: 건조경보), 그 밖은 번역(없으면 원문) */
export function warnName(a) {
  if (lang() === "ko") return a.preliminary && a.level !== "예비특보" ? `${a.kind} 예비특보` : `${a.kind}${a.level}`;
  const k = t("alerts.kind." + a.kindKey), l = t("alerts.level." + (a.preliminary ? "preliminary" : a.levelKey));
  return `${k.startsWith("alerts.") ? a.kind : k} ${l.startsWith("alerts.") ? a.level : l}`;
}
/** "2026-12-08T10:00:00+09:00" → "12/8 10:00" (도시 시간대) */
export function shortTime(iso, tz = "Asia/Seoul") {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return "–";
  const s = dateToLocal(d, tz);
  return `${+s.slice(5, 7)}/${+s.slice(8, 10)} ${s.slice(11, 16)}`;
}
const tyName = (ty) => (lang() === "ko" ? ty.name || ty.nameEn : ty.nameEn || ty.name) || "";

const seen = new Map(); // 도시 id → {city, units} (누르면 시트에 씀)

/** 날씨 화면 자리(받기 전에도 자리만 둠 — 받으면 fillAlertSlots 가 채움) */
export function alertsSlot(city, units) {
  seen.set(city.id, { city, units });
  return `<div class="wx-alerts" data-alerts="${esc(city.id)}">${alertsHTML(city, units)}</div>`;
}
/** 받아 온 뒤 화면에 있는 그 도시 자리들을 채움 */
export function fillAlertSlots(city) {
  if (typeof document === "undefined") return;
  const s = seen.get(city.id);
  for (const el of document.querySelectorAll(`.wx-alerts[data-alerts="${CSS.escape(city.id)}"]`)) el.innerHTML = alertsHTML(city, s?.units);
}
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-act=alerts]");
    if (!b) return;
    const s = seen.get(b.dataset.city);
    if (s) { e.preventDefault(); e.stopPropagation(); openAlertsSheet(s.city, s.units); }
  });
}

/** 띠 + 태풍 카드 HTML (깃발 꺼짐·해당 없음이면 빈 글) */
export function alertsHTML(city, units) {
  const v = peekAlerts(city);
  if (!v) return "";
  const tz = city.tz || "Asia/Seoul";
  let out = "";
  if (v.items.length) {
    const top = v.items[0], lvl = top.preliminary ? "pre" : top.levelKey;
    const part = top.match === "province" && v.prov ? ` <small>· ${esc(t("alerts.part", { prov: provName(v.prov) }))}</small>` : "";
    const more = v.items.length > 1 ? ` <small>${esc(t("alerts.more", { n: v.items.length - 1 }))}</small>` : "";
    out += `<button type="button" class="wx-alert lv-${esc(lvl)}" data-act="alerts" data-city="${esc(city.id)}" aria-haspopup="dialog">
      <b>${esc(warnName(top))}</b>${part}${more}<span class="wx-alert-src">${esc(v.issuedAt ? t("alerts.issued", { time: shortTime(v.issuedAt, tz) }) : t("srcName.kma"))}</span></button>`;
  }
  for (const ty of v.typhoons) {
    out += `<button type="button" class="card wx-typhoon" data-act="alerts" data-city="${esc(city.id)}" aria-haspopup="dialog">
      <span class="wt-h"><b>${esc(t("typhoon.title", { name: tyName(ty) }))}</b><small class="muted">${esc(t("alerts.issued", { time: shortTime(ty.issuedAt, tz) }))}</small></span>
      <span class="wt-l">${esc(t("typhoon.closest", { time: shortTime(ty.at, tz), km: dist(ty.km, units) }))}</span></button>`;
  }
  return out;
}

/** 자세히 시트 */
export function alertsDetailHTML(city, units) {
  const v = peekAlerts(city);
  if (!v) return "";
  const tz = city.tz || "Asia/Seoul";
  const rows = v.items.map((a) => `<li><b>${esc(warnName(a))}</b>${a.match === "province" && v.prov ? ` <small class="muted">· ${esc(t("alerts.part", { prov: provName(v.prov) }))}</small>` : ""}
    ${a.when ? `<div class="tiny">${esc(t("alerts.when"))}: ${esc(a.when)}</div>` : ""}
    ${a.areaText ? `<div class="tiny muted">${esc(t("alerts.area"))}: ${esc(a.areaText)}</div>` : ""}</li>`).join("");
  const tys = v.typhoons.map((ty) => {
    const n = ty.now;
    const track = ty.track.slice(0, 8).map((p) => `<li>${esc(shortTime(p.time, tz))} · ${p.lat.toFixed(1)}°N ${p.lon.toFixed(1)}°E${p.ps != null ? ` · ${p.ps} hPa` : ""}${p.ws != null ? ` · ${p.ws} m/s` : ""}</li>`).join("");
    return `<h4>${esc(t("typhoon.title", { name: tyName(ty) }))} <small class="muted">${esc(t("alerts.issued", { time: shortTime(ty.issuedAt, tz) }))}</small></h4>
      <p>${esc(t("typhoon.closest", { time: shortTime(ty.at, tz), km: dist(ty.km, units) }))}</p>
      ${n && n.ps != null && n.ws != null ? `<p class="tiny">${esc(t("typhoon.now", { ps: n.ps, ws: n.ws }))}${n.r15 != null ? ` · ${esc(t("typhoon.r15", { km: dist(n.r15, units) }))}` : ""}</p>` : ""}
      ${track ? `<div class="tiny muted">${esc(t("typhoon.track"))}</div><ul class="wt-track tiny">${track}</ul>` : ""}
      <p class="tiny muted">${esc(t("typhoon.basis"))}</p>`;
  }).join("");
  return `${v.items.length ? `<h3>${esc(t("alerts.title"))} <small class="muted">${esc(v.issuedAt ? t("alerts.issued", { time: shortTime(v.issuedAt, tz) }) : "")}</small></h3><ul class="wx-alert-list">${rows}</ul>` : ""}${tys}
    <p class="tiny muted">${esc(t("alerts.note"))}</p>
    <p><a class="btn" href="https://www.weather.go.kr/" target="_blank" rel="noopener">${esc(t("alerts.link"))}</a></p>`;
}

/** 시트 열기 (드론 안내와 같은 모양) */
export function openAlertsSheet(city, units) {
  const html = alertsDetailHTML(city, units);
  if (!html) return;
  const wrap = document.createElement("div");
  wrap.className = "sheet-wrap";
  wrap.innerHTML = `<div class="sheet dr-guide" role="dialog" aria-modal="true" aria-label="${esc(t("alerts.title"))}"><div class="dr-guide-body">${html}</div><button type="button" class="sheet-btn cancel" data-close>${esc(t("close"))}</button></div>`;
  const done = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") done(); };
  wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.closest("[data-close]")) done(); });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(wrap);
  wrap.querySelector("[data-close]")?.focus();
}
