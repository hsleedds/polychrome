// 중기 기온 도시 코드 확인 — server/functions/_shared/kma-mid.js 의 TA_CITIES · TA_CITIES_UNVERIFIED 를
// 기상청_예보구역정보 조회서비스(getFcstZoneCd) 목록과 대조해, 코드별 맞음/틀림과 이름으로 찾은 공식 코드를 보여 준다.
//
// 사용(키가 있는 곳에서만 돈다 — 키·토큰 값은 저장소에 적지 않음):
//   KMA_KEY=… node tools/verify-mid-codes.mjs
//   ALERTS_URL=https://<프로젝트>.supabase.co/functions/v1/alerts ADMIN_TOKEN=… node tools/verify-mid-codes.mjs
//       → 배포된 alerts 함수가 서버에서 대조(?job=verify, 헤더 x-admin-token)
//   node tools/verify-mid-codes.mjs --offline   data/kma-zones.json 에 저장된 fcstZones 로 대조(fetch-kma-zones 를 키로 한 번 돌린 뒤)
//   --json  결과를 JSON 으로
// 결과로 확인된 「확인 필요」 도시는 kma-mid.js 에서 TA_CITIES 로 옮기고(코드가 틀렸으면 공식 코드로) node tools/sync-shared.mjs.
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const imp = (p) => import(pathToFileURL(join(root, p)).href);

/** 결과 → 읽기 쉬운 줄들 */
export function report(rows) {
  const out = [];
  for (const list of [...new Set(rows.map((r) => r.list))]) {
    out.push(`\n[${list}]`);
    for (const r of rows.filter((x) => x.list === list)) {
      const off = r.official.map((o) => o.regId).join(", ") || "이름으로 못 찾음";
      out.push(`${r.ok ? "  맞음" : "  틀림"}  ${r.name.padEnd(5, "　")} ${r.code}${r.ok ? "" : `  (그 코드 = ${r.found || "없음"} · 공식 ${off})`}`);
    }
  }
  const bad = rows.filter((r) => !r.ok).length;
  out.push(`\n${rows.length}곳 중 맞음 ${rows.length - bad} · 틀림/없음 ${bad}`);
  return out.join("\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const asJson = process.argv.includes("--json");
  const M = await imp("server/functions/_shared/kma-mid.js");
  const A = await imp("server/functions/_shared/kma-alerts.js");
  const lists = { TA_CITIES: M.TA_CITIES, TA_CITIES_UNVERIFIED: M.TA_CITIES_UNVERIFIED };
  let rows;
  if (process.argv.includes("--offline")) {
    const { readDoc } = await imp("tools/fetch-kma-zones.mjs");
    const z = readDoc()?.fcstZones || [];
    if (!z.length) { console.error("data/kma-zones.json 에 fcstZones 가 없음 — 먼저 키로 node tools/fetch-kma-zones.mjs"); process.exit(2); }
    rows = A.verifyMidCodes(z, lists);
  } else if (process.env.ALERTS_URL && process.env.ADMIN_TOKEN) {
    const r = await fetch(process.env.ALERTS_URL.replace(/\/$/, "") + "?job=verify", { headers: { "x-admin-token": process.env.ADMIN_TOKEN } });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.ok) { console.error("alerts ?job=verify 실패: " + (j?.error || r.status)); process.exit(1); }
    rows = j.result;
  } else if (process.env.KMA_KEY) {
    const { fetchFcstZones } = await imp("tools/fetch-kma-zones.mjs");
    rows = A.verifyMidCodes(await fetchFcstZones({ KMA_KEY: process.env.KMA_KEY }), lists);
  } else {
    console.error("KMA_KEY 또는 ALERTS_URL+ADMIN_TOKEN 이 필요합니다(또는 --offline).");
    process.exit(2);
  }
  console.log(asJson ? JSON.stringify(rows, null, 1) : report(rows));
}
