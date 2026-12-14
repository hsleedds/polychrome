/* Polychrome 앱 진입점: 설정 → 상태 → 문구 → 스위치 → 주소(#) 라우터 */
import { SB_URL, SB_KEY, APP_VERSION } from "./config.js";
import { createStore, safeStorage } from "./state.js";
import { setLang, t } from "./i18n.js";
import { loadFlags, flag, verifyAdmin, setSourcePref } from "./data.js";
import { W } from "./core.js";
import { renderWeather } from "./ui/weather.js";
import { mountLangButton } from "./ui/lang-flags.js";
import { renderDetail } from "./ui/detail.js";
import { renderSearch } from "./ui/search.js";
import { renderSettings } from "./ui/settings.js";
import { renderShootMenu, renderShootPlaceholder } from "./ui/shoot.js";
import { renderAuroraList, renderAuroraDetail } from "./ui/aurora.js";
import { renderSilhouette } from "./ui/silhouette.js";
import { renderShootLine } from "./ui/shootline.js";
import { renderDrone } from "./ui/drone.js";
import { renderShootcast } from "./ui/shootcast.js";
import { renderQuake } from "./ui/quake.js";
import { renderAccuracy } from "./ui/admin.js";
import { gate } from "./ui/adgate.js";
import { setOmProxy } from "./om-proxy.js";
import { applyTheme } from "./theme.js";
import { toast } from "./ui/dom.js";
import { icon } from "./icons.js";

try { window.RC_VERSION = APP_VERSION; } catch { /* 오류 기록(app/errlog.js)에 판 번호 */ }
const store = createStore(safeStorage(typeof localStorage !== "undefined" ? localStorage : null), navigator.language);
try { applyTheme(store.get().theme); } catch { /* */ }
// SPEC 12 예보 출처: 설정이 바뀌면 데이터 계층에 바로 반영 (캐시 키에 출처 서명이 들어가 새로 불러옴)
setSourcePref(store.get().fsrc);
store.subscribe((s) => setSourcePref(s.fsrc));

// WeatherCore 설정 (기상청 함수는 스위치 kma로)
try { W()?.config?.({ kma: () => flag("kma"), kmaMid: () => flag("kma_mid"), sbUrl: () => SB_URL, sbKey: () => SB_KEY }); } catch (e) { console.warn(e); }

/* ---------- 내 위치(GPS) — 신고 수리 뒤 모두에게(HS 12-08) ---------- */
let gpsP = null, gpsDenied = false; // 이번 실행에서 위치를 못 받았으면 「내 위치」 장을 뺌(같은 도시가 두 장 나오던 것, 12-15 가상 시험)
function getGpsCity() {
  if (gpsP) return gpsP;
  gpsP = new Promise((resolve) => {
    if (!navigator.geolocation) { gpsDenied = true; return resolve(null); }
    navigator.geolocation.getCurrentPosition((p) => {
      const lat = Math.round(p.coords.latitude * 1000) / 1000, lon = Math.round(p.coords.longitude * 1000) / 1000;
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Seoul";
      const kr = lat > 33 && lat < 38.7 && lon > 124.5 && lon < 131;
      gpsDenied = false;
      resolve({ id: "gps", name_ko: "내 위치", name_en: "My location", lat, lon, tz, country: kr ? "KR" : "" });
    }, () => { gpsP = null; gpsDenied = true; resolve(null); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 10 * 60e3 });
  });
  return gpsP;
}

/* ---------- 라우터 ---------- */
const stack = [];
const screen = document.getElementById("screen");
const ctx = {
  store, pagerIdx: null,
  isAdmin: () => !!store.get().admin,
  gpsEnabled: () => (!!store.get().admin || flag("gps_public")) && !gpsDenied,
  gpsDenied: () => gpsDenied && (!!store.get().admin || flag("gps_public")),
  getGpsCity,
  go: (h) => { location.hash = h; },
  back() {
    if (stack.length > 1) history.back();
    else { const parts = route().parts; location.hash = parts[0] === "aurora" && parts[1] ? "#/aurora" : parts[0] === "aurora" || parts[0] === "shoot" ? "#/shoot" : parts[0] === "accuracy" ? "#/settings" : "#/weather"; }
  },
  rerender: () => render({ keep: true }), // 설정 등에서 값만 바꿀 때: 스크롤·포커스 그대로(HS 12-15 가상 시험)
  async applyLang() { await setLang(store.get().lang); paintNav(); },
};

let lastTab = "weather"; // 「지역 추가」는 들어온 탭을 그대로 강조(설정에서 들어오면 설정, 12-15 가상 시험)
function route() {
  const h = (location.hash || "#/weather").replace(/^#\/?/, "");
  const parts = h.split("/").filter(Boolean).map(decodeURIComponent);
  const tab = parts[0] === "add" ? (parts[1] === "aurora" ? "shoot" : lastTab) : ["shoot", "aurora"].includes(parts[0]) ? "shoot" : ["settings", "accuracy"].includes(parts[0]) ? "settings" : "weather";
  if (parts[0] !== "add") lastTab = tab;
  return { parts, tab };
}

function paintNav() {
  const nav = document.getElementById("tabs");
  const tab = route().tab;
  const items = [["weather", "cloud"], ["shoot", "camera"], ["settings", "settings"]];
  nav.setAttribute("aria-label", t("a11y.tabs"));
  nav.innerHTML = items.map(([k, ic]) => `<a href="#/${k}" class="${tab === k ? "on" : ""}" ${tab === k ? 'aria-current="page"' : ""}>${icon(ic, { cls: "md" })}<span>${t("tab." + k)}</span></a>`).join("");
  document.title = t("app.title");
  const skip = document.querySelector("a.skip"); if (skip) skip.textContent = t("a11y.skip"); // 「본문으로」도 고른 언어로(12-15)
}

let renderSeq = 0;
function render(opts = {}) {
  const keepY = opts.keep ? window.scrollY : null, keepFocus = opts.keep ? document.activeElement?.dataset : null;
  const { parts } = route();
  const my = ++renderSeq;
  const el = document.createElement("div");
  el.className = "screen-inner";
  screen.replaceChildren(el);
  const top = parts[0] || "weather";
  document.body.dataset.screen = top === "weather" ? (store.get().layout === "A" ? "weather-a" : "weather") : "sub";
  paintNav();
  try {
    if (top === "weather") {
      renderWeather(el, ctx);
      /* 람스식(HS 12-13): 날씨 화면의 국기 버튼은 뺌 — 언어는 설정에서 */
    }
    else if (top === "city" && parts[1]) renderDetail(el, ctx, parts[1], parts[2] === "day" ? parts[3] : null);
    else if (top === "add") renderSearch(el, ctx, parts[1] === "aurora" ? "aurora" : "weather");
    else if (top === "settings") renderSettings(el, ctx);
    else if (top === "shoot" && ["dates", "view"].includes(parts[1])) { location.replace("#/shoot/silhouette"); return; } // 해·달 맞추기로 통합
    else if (top === "shoot" && parts[1] === "silhouette") gate(el, ctx, "silhouette", "shoot.silhouette", () => renderSilhouette(el, ctx));
    else if (top === "shoot" && parts[1] === "line") gate(el, ctx, "line", "shoot.line", () => renderShootLine(el, ctx));
    else if (top === "shoot" && parts[1] === "drone") gate(el, ctx, "drone", "shoot.drone", () => renderDrone(el, ctx));
    else if (top === "shoot" && parts[1] === "forecast") gate(el, ctx, "forecast", "shoot.forecast", () => renderShootcast(el, ctx));
    else if (top === "shoot" && parts[1] === "quake") renderQuake(el, ctx);
    else if (top === "shoot" && parts[1]) renderShootPlaceholder(el, ctx, parts[1]);
    else if (top === "shoot") renderShootMenu(el, ctx);
    else if (top === "aurora" && parts[1]) gate(el, ctx, "aurora", "shoot.aurora", () => renderAuroraDetail(el, ctx, parts[1]));
    else if (top === "aurora") gate(el, ctx, "aurora", "shoot.aurora", () => renderAuroraList(el, ctx));
    else if (top === "accuracy") renderAccuracy(el, ctx);
    else { location.replace("#/weather"); return; }
  } catch (e) {
    console.error(e);
    el.innerHTML = `<p class="pad">${t("error.render")}</p>`;
  }
  if (keepY != null) {
    window.scrollTo(0, keepY);
    // 누른 단추를 다시 찾아 포커스(같은 data-* 값) — 화면 읽기 위치가 맨 위로 튀지 않게
    const k = keepFocus && Object.entries(keepFocus)[0];
    if (k) el.querySelector(`[data-${k[0].replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}="${CSS.escape(String(k[1]))}"]`)?.focus({ preventScroll: true });
  } else if (my === renderSeq && top !== "weather") window.scrollTo(0, 0);
  el.querySelector("h1")?.setAttribute("tabindex", "-1");
}

let replacing = false, jumping = false;
window.addEventListener("hashchange", () => {
  const h = location.hash;
  if (jumping) jumping = false;
  else if (replacing) { stack[stack.length - 1] = h; replacing = false; }
  else if (stack.length > 1 && stack[stack.length - 2] === h) stack.pop(); else stack.push(h);
  render();
});

/* 아래 탭(HS 12-15 가상 시험: 탭을 오갈 때마다 기록이 쌓여 뒤로 키를 여러 번 눌러야 앱이 닫혔음)
 * 날씨 → 다른 탭: 기록 하나 추가(뒤로 = 날씨) · 다른 탭끼리: 바꿔치기 · 날씨 탭: 처음 날씨로 되돌아감 · 지금 탭 다시 누름: 그 탭 첫 화면·맨 위 */
document.addEventListener("click", (e) => {
  const a = e.target.closest("#tabs a[href^='#/']"); if (!a) return;
  e.preventDefault();
  const target = a.getAttribute("href"), to = target.slice(2), cur = route();
  if (cur.tab === to) { if (cur.parts.length > 1 || (cur.parts[0] || "weather") !== to) { replacing = true; location.replace(target); } else window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  if (to === "weather" && stack.length > 1 && /^#\/weather$|^$/.test(stack[0] || "")) { const n = stack.length - 1; stack.length = 1; jumping = true; history.go(-n); return; }
  if (cur.tab === "weather") location.hash = target;
  else { replacing = true; location.replace(target); }
}, true);

/* 탭 이동·뒤로·카드 탭 (전역 위임) */
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act=back]");
  if (b) { e.preventDefault(); ctx.back(); return; }
  const l = e.target.closest("[data-href]");
  if (l && !e.target.closest("a,button")) { location.hash = l.dataset.href; }
});
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[data-href]")) { e.preventDefault(); location.hash = e.target.dataset.href; }
});

/* ---------- 시작 화면 ---------- */
// 3.5초 보여 주고 0.35초 동안 사라짐(HS 12-06). 앱 준비가 늦어도 최대 6초(index.html). 탭하면 건너뜀.
const SPLASH_MIN_MS = 3500; // HS 12-06: 3.5초
function hideSplash() {
  const s = document.getElementById("splash"); if (!s) return;
  const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - (window.__splashT0 || 0)));
  setTimeout(() => { s.classList.add("out"); setTimeout(() => s.remove(), 400); }, wait);
}

/* ---------- 시작 ---------- */
async function boot() {
  await setLang(store.get().lang);
  // 관리자 토큰: 주소에서 바로 지우고 서버 확인
  const sp = new URLSearchParams(location.search);
  const token = sp.get("admin");
  if (token) {
    sp.delete("admin");
    const q = sp.toString();
    history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash);
    verifyAdmin(token).then((a) => {
      if (a) { store.setAdmin(a); toast(t("admin.verified")); ctx.pagerIdx = null; render(); }
      else toast(t("admin.failed"));
    });
  }
  await Promise.race([loadFlags(), new Promise((r) => setTimeout(r, 1500))]);
  // 시험용: 주소에 ?om=1 이면 서버 캐시(om)를 켜고, ?om=0 이면 끈다(깃발보다 먼저). 그 밖에는 서버 깃발 om_proxy.
  const omQ = new URLSearchParams(location.search).get("om");
  setOmProxy(omQ === "1" ? true : omQ === "0" ? false : flag("om_proxy"));
  stack.push(location.hash || "#/weather");
  if (!location.hash) history.replaceState(null, "", location.pathname + location.search + "#/weather");
  render();
  hideSplash();
  if (!W()) toast(t("error.core"));
  // 오래 켜 둔 화면: 15분마다 날씨 탭 다시 그리기
  setInterval(() => { if (route().tab === "weather" && document.visibilityState === "visible" && route().parts[0] !== "add") render(); }, 15 * 60e3);
}
boot();

/* 누름 반응(HS 12-13 원칙, 12-15 가상 시험: 눌림 표시·진동이 없었음) — 누를 수 있는 것을 누르는 순간 짧은 진동.
 * 안드로이드 앱은 VIBRATE 권한으로 navigator.vibrate 가 동작. 아이폰 사파리는 웹 진동이 없어 모양 변화만(CSS :active). */
const PRESSABLE = "button:not(:disabled),a[href],[role=link],[role=tab],[data-href],summary,label.seg-opt,.day-row,.result,.cell,input[type=checkbox],input[type=radio],select";
document.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse") return;
  if (e.target.closest(PRESSABLE)) { try { navigator.vibrate?.(8); } catch { /* 지원 안 함 */ } }
}, { passive: true });
