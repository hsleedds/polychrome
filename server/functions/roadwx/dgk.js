// ⚠ 복사본 — 원본: server/functions/_shared/dgk.js (고친 뒤 node tools/sync-shared.mjs)
// 공공데이터포털(apis.data.go.kr) · 기상청 API허브 응답 판독 (Deno·Node 공용). 원본 — 함수 폴더의 dgk.js 는 복사본.
// 쓰는 곳: roadwx · obsnow
//
// 공공데이터포털은 키 문제일 때 dataType=JSON 이어도 XML로 답한다:
//   <OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode>…
// 정상 JSON: {response:{header:{resultCode:"00", resultMsg:"NORMAL_SERVICE"}, body:{items:{item:[…]}, totalCount}}}
// 알려진 코드: 00 정상 · 03 NO_DATA · 10 잘못된 요청 · 12 서비스 없음 · 20 접근 거부(활용신청 안 됨) · 22 한도 초과
//              · 30 등록되지 않은 키 · 31 기한 만료 · 32 등록되지 않은 IP · 99 기타
// 활용신청 직후(승인 전·동기화 전)에는 20·30 이나 HTTP 401/403 「Unauthorized」로 온다 → not_approved.

const NOT_APPROVED = new Set(["20", "30", "31", "32"]);

/** 응답 글자 → {status:'ok'|'no_data'|'not_approved'|'limited'|'error', code, msg, items:[]} */
export function readDgk(text, httpStatus = 200) {
  const s = String(text ?? "");
  if (httpStatus === 401 || httpStatus === 403 || /^\s*Unauthorized/i.test(s)) return { status: "not_approved", code: String(httpStatus), msg: "unauthorized", items: [] };
  if (httpStatus === 429) return { status: "limited", code: "429", msg: "too_many", items: [] };
  let j = null;
  try { j = JSON.parse(s); } catch { /* XML 또는 글자 */ }
  if (!j) {
    const code = (s.match(/<returnReasonCode>\s*(\d+)\s*</) || s.match(/<resultCode>\s*(\d+)\s*</) || [])[1] || "";
    const msg = (s.match(/<returnAuthMsg>\s*([^<]+)</) || s.match(/<resultMsg>\s*([^<]+)</) || s.match(/<errMsg>\s*([^<]+)</) || [])[1] || "non_json";
    return { status: classify(code, msg, httpStatus), code, msg: msg.trim(), items: [] };
  }
  const hd = j?.response?.header || {};
  const code = String(hd.resultCode ?? "");
  const msg = String(hd.resultMsg ?? "");
  if (code !== "00") return { status: classify(code, msg, httpStatus), code, msg, items: [] };
  const it = j?.response?.body?.items?.item ?? j?.response?.body?.items;
  const items = Array.isArray(it) ? it : it && typeof it === "object" ? [it] : [];
  return { status: items.length ? "ok" : "no_data", code, msg, items };
}

function classify(code, msg, httpStatus) {
  if (NOT_APPROVED.has(code) || /NOT_REGISTERED|ACCESS_DENIED|UNAUTHORIZED|EXPIRED/i.test(msg)) return "not_approved";
  if (code === "22" || /LIMITED_NUMBER/i.test(msg)) return "limited";
  if (code === "03" || /NO_DATA/i.test(msg)) return "no_data";
  if (httpStatus >= 500) return "error";
  return "error";
}

/** 기상청 API허브(apihub.kma.go.kr typ01 글자 응답) 판독 상태. 인증 실패 문구는 「확인 필요」 — 401/403 과 흔한 문구만 본다. */
export function hubStatus(text, httpStatus = 200) {
  const s = String(text ?? "");
  if (httpStatus === 401 || httpStatus === 403) return "not_approved";
  // 정상 응답은 「#」 머리줄로 시작한다. 그렇지 않은데 인증 문구가 있으면 미승인으로 본다.
  if (!/^\s*#/.test(s) && /인증|authKey|unauthori[sz]ed|not\s+allowed|권한/i.test(s.slice(0, 300))) return "not_approved";
  if (httpStatus === 429) return "limited";
  if (httpStatus >= 400) return "error";
  return "ok";
}

/** 숫자 칸 읽기: 빈 값·"-"는 null. missing = 그 칸의 결측 표시 값들(예: [-9, -99]).
 *  기온 -9.0℃ 같은 진짜 값이 있으므로 결측 표시는 칸마다 따로 준다. */
export function num(v, missing = []) {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === "" || s === "-") return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return missing.includes(n) ? null : n;
}

/** KST 시각 글자 → "YYYY-MM-DDTHH:MM+09:00"
 *  받는 꼴: "202612081400" · "2026120814" · "2026-12-08 14:00" · ("20261208", "1400") */
export function kstIso(a, b) {
  let s = String(a ?? "").replace(/[^0-9]/g, "") + (b != null ? String(b).replace(/[^0-9]/g, "").padStart(4, "0") : "");
  if (s.length === 10) s += "00";
  if (s.length < 12) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}+09:00`;
}

/** 지금(KST) 날짜·시각 조각 */
export function kstParts(ms = Date.now()) {
  const d = new Date(ms + 9 * 3600e3);
  const p2 = (n) => String(n).padStart(2, "0");
  return { ymd: `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}`, hh: p2(d.getUTCHours()), mi: p2(d.getUTCMinutes()), d };
}
/** "YYYY-MM-DDTHH:MM+09:00" → 지금부터 몇 분 전 */
export function ageMin(iso, ms = Date.now()) { const t = Date.parse(iso); return Number.isFinite(t) ? Math.round((ms - t) / 6e4) : null; }
