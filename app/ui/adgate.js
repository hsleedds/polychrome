/* 출사 기능 잠금 화면 + 광고 보기 (HS 12-06). 판정은 ../access.js */
import { t } from "../i18n.js";
import { esc, header } from "./dom.js";
import { icon } from "../icons.js";
import { loadAccess, saveAccess, checkAccess, grantPass, remain } from "../access.js";
import { flag } from "../data.js";

/* 광고 제공자: 지금은 시험용 화면(5초). 출시 때 바꿀 자리
 * - 웹: Google Ad Manager 보상형 광고(rewarded) · 앱: AdMob 보상형 광고 (갤럭시·아이폰 모두)
 * 약속: show() → Promise<boolean> (끝까지 보면 true) */
const AD_SECONDS = 5;
const PROVIDERS = {
  test() {
    return new Promise((resolve) => {
      const w = document.createElement("div");
      w.className = "ad-wrap";
      w.innerHTML = `<div class="ad-box" role="dialog" aria-modal="true" aria-label="${esc(t("ad.title"))}">
        <span class="ad-tag">${esc(t("ad.testTag"))}</span>
        <div class="ad-body">${icon("camera", { cls: "md" })}<p>${esc(t("ad.testBody"))}</p></div>
        <div class="ad-bar"><i></i></div>
        <div class="ad-foot"><span class="ad-left" aria-live="polite"></span><button type="button" class="btn" disabled>${esc(t("ad.close"))}</button></div></div>`;
      document.body.appendChild(w);
      const btn = w.querySelector("button"), left = w.querySelector(".ad-left"), bar = w.querySelector(".ad-bar i");
      let s = AD_SECONDS;
      const tick = () => {
        left.textContent = s > 0 ? t("ad.wait", { s }) : t("ad.done");
        bar.style.width = ((AD_SECONDS - s) / AD_SECONDS * 100) + "%";
        if (s <= 0) { btn.disabled = false; btn.focus(); return; }
        s--; setTimeout(tick, 1000);
      };
      tick();
      btn.addEventListener("click", () => { w.remove(); resolve(true); });
    });
  },
};
export function showAd() { return PROVIDERS.test(); }

const who = (ctx) => ({ member: !!ctx.store.get().member, admin: !!ctx.store.get().admin || !flag("ad_gate") });

/** 남은 시간 글 */
export function untilText(until, now = Date.now()) {
  const r = remain(until, now);
  return r.d > 0 ? t("acc.leftD", { d: r.d, h: r.h }) : t("acc.leftH", { h: Math.max(1, r.totalH) });
}

/** 메뉴 줄 오른쪽 표시 */
export function accessChip(ctx, feature, now = Date.now()) {
  const a = checkAccess(loadAccess(now), feature, now, who(ctx));
  if (a.why === "free") return `<span class="chip acc-free">${esc(t("acc.free"))}</span>`;
  if (a.why === "admin" || a.why === "trial" || a.why === "memberTrial") return "";
  if (a.ok) return `<span class="chip acc-pass">${esc(untilText(a.until, now))}</span>`;
  return `<span class="chip acc-lock">${icon("lock", { cls: "sm" })} ${esc(t("acc.adChip"))}</span>`;
}

/** 출사 메뉴 위 안내 띠 (체험 기간) */
export function trialBanner(ctx, now = Date.now()) {
  const st = loadAccess(now), w = who(ctx);
  if (w.admin) return "";
  const a = checkAccess(st, "forecast", now, w);
  if (a.why === "trial" || a.why === "memberTrial") return `<p class="acc-banner">${esc(t(a.why === "trial" ? "acc.trial" : "acc.memberTrial", { left: untilText(a.until, now) }))}</p>`;
  return `<p class="acc-banner muted">${esc(t(w.member ? "acc.ruleMember" : "acc.ruleGuest"))}</p>`;
}

/** 기능 화면 앞 문지기: 열려 있으면 draw(), 아니면 잠금 화면 */
export function gate(root, ctx, feature, titleKey, draw) {
  const now = Date.now(), w = who(ctx);
  if (checkAccess(loadAccess(now), feature, now, w).ok) { draw(); return; }
  root.innerHTML = header(t(titleKey), { backLabel: t("back") }) + `<div class="pad"><section class="card acc-lockcard">
      <div class="acc-ic">${icon("lock", { cls: "md" })}</div>
      <h2>${esc(t("acc.lockTitle"))}</h2>
      <p>${esc(t(w.member ? "acc.lockMember" : "acc.lockGuest"))}</p>
      <button type="button" class="btn acc-watch">${esc(t("acc.watch"))}</button>
      ${w.member ? "" : `<p class="muted tiny">${esc(t("acc.joinHint"))}</p>`}
    </section></div>`;
  root.querySelector(".acc-watch").addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    const ok = await showAd();
    if (!ok) { e.currentTarget.disabled = false; return; }
    saveAccess(grantPass(loadAccess(), feature, Date.now(), w));
    if (root.isConnected) draw();
  });
}
