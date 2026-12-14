/* 관리자 적중률 화면: ① 리드별 정확도(accuracy_tier, 5묶음 + 1일 단위 펼치기) ② weights 표 그대로.
 * 둘 다 익명 읽기 표(집계 숫자만). 비었거나 없으면 「데이터 쌓는 중」 */
import { getWeights, getAccuracy } from "../data.js";
import { groupAccuracy } from "../accuracy.js";
import { t } from "../i18n.js";
import { esc, header } from "./dom.js";

const f3 = (v) => (v == null || isNaN(v) ? "–" : (+v).toFixed(3));
const f1 = (v) => (v == null || isNaN(v) ? "–" : (+v).toFixed(1));
const winName = (w) => (t.has("admin.win." + w) ? t("admin.win." + w) : w);

/** 리드별 정확도 카드들 (순수 HTML) */
export function accuracyHTML(rows) {
  const groups = groupAccuracy(rows);
  if (!groups.length) return "";
  const head = (lead) => `<tr><th>${esc(t("admin.acc.src"))}</th>${lead ? `<th>${esc(t("admin.acc.lead"))}</th>` : ""}<th>${esc(t("admin.acc.win"))}</th><th>${esc(t("admin.acc.days"))}</th><th>${esc(t("admin.acc.n"))}</th><th>CSI</th><th>Brier</th><th>${esc(t("admin.acc.tmax"))}</th><th>${esc(t("admin.acc.tmin"))}</th></tr>`;
  const row = (r, lead) => `<tr><td>${esc(r.source + "/" + r.model)}</td>${lead ? `<td>${esc(r.lead_bucket)}</td>` : ""}<td>${esc(winName(r.win))}</td><td>${esc(String(r.days ?? "–"))}</td><td>${esc(String(r.n ?? "–"))}</td><td>${f3(r.csi)}</td><td>${f3(r.brier)}</td><td>${r.tmax_n ? f1(r.tmax_mae) : "–"}</td><td>${r.tmin_n ? f1(r.tmin_mae) : "–"}</td></tr>`;
  const table = (list, lead) => `<div class="table-wrap"><table><thead>${head(lead)}</thead><tbody>${list.map((r) => row(r, lead)).join("")}</tbody></table></div>`;
  return `<section class="card"><h3 class="card-h">${esc(t("admin.acc.title"))}</h3><p class="muted tiny">${esc(t("admin.acc.hint"))}</p></section>` +
    groups.map((g) => `<section class="card acc-tier" data-group="${esc(g.group)}"><h3 class="card-h">${esc(t("admin.lead." + g.group))}</h3>
      ${g.total.length ? table(g.total, false) : ""}
      ${g.fine.length ? `<details${g.total.length ? "" : " open"}><summary class="muted tiny">${esc(t("admin.acc.detail"))}</summary>${table(g.fine, true)}</details>` : ""}</section>`).join("");
}

export async function renderAccuracy(root, ctx) {
  root.innerHTML = header(t("admin.accuracy"), { backLabel: t("back") }) + `<div class="pad acc"><div class="spin" aria-hidden="true"></div></div>`;
  const body = root.querySelector(".acc");
  if (!ctx.isAdmin()) { body.innerHTML = `<p class="muted">${esc(t("admin.only"))}</p>`; return; }
  const [acc, rows] = await Promise.all([getAccuracy().catch(() => null), getWeights()]);
  if (!root.isConnected) return;
  const accHtml = accuracyHTML(acc);
  // 둘 다 받기 실패(null)면 「쌓는 중」이 아니라 「불러오지 못했어요」 — 서버 고장을 알아챌 수 있게(12-15 가상 시험)
  if (acc == null && rows == null) {
    body.innerHTML = `<section class="card center"><p>${esc(t("admin.loadFail"))}</p><button class="btn" data-acc-retry>${esc(t("retry"))}</button></section>`;
    body.querySelector("[data-acc-retry]").addEventListener("click", () => renderAccuracy(root, ctx));
    return;
  }
  if ((!rows || !rows.length) && !accHtml) {
    body.innerHTML = `<section class="card center"><p class="big">${esc(t("admin.collecting"))}</p><p class="muted">${esc(t("admin.collectingHint"))}</p></section>`;
    return;
  }
  let wHtml = "";
  if (rows && rows.length) {
    // 열: 행들의 키 합집합 (숫자는 소수 3자리)
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !/^(id|created_at)$/.test(k));
    const cell = (v) => (typeof v === "number" ? (Number.isInteger(v) ? v : v.toFixed(3)) : v == null ? "–" : typeof v === "object" ? JSON.stringify(v) : String(v));
    wHtml = `<section class="card"><h3 class="card-h">${esc(t("admin.weights"))} <small class="muted">${rows.length}</small></h3>
    <div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(cell(r[c]))}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
  }
  body.innerHTML = accHtml + wHtml;
}
