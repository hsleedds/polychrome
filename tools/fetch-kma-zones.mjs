// 예보구역·시군구 표 만들기 → data/kma-zones.json + server/functions/_shared/kma-zones-data.js(alerts 함수가 씀)
//
// 특보 API 는 구역 경계(다각형)를 주지 않는다 → 지점은 가장 가까운 시·군·구(앱 app/data/regions-kr.js 좌표)로 정하고,
// 특보 글의 구역 이름과 이름으로 짝 짓는다(server/functions/_shared/kma-alerts.js alertsForPlace).
// 키가 있으면 기상청_예보구역정보 조회서비스(getFcstZoneCd) 목록도 받아 함께 적는다(중기 코드 확인·나중 정밀화용).
//
// 사용:
//   node tools/fetch-kma-zones.mjs                       시·군·구 표만 다시 만듦(키 없이, 기존 fcstZones 는 그대로 둠)
//   KMA_KEY=… node tools/fetch-kma-zones.mjs             공공데이터포털 키로 바로 받기(HS 컴퓨터 등 키가 있는 곳)
//   ALERTS_URL=https://<프로젝트>.supabase.co/functions/v1/alerts ADMIN_TOKEN=… node tools/fetch-kma-zones.mjs
//                                                        배포된 alerts 함수(?job=zones)를 거쳐 받기 — 키는 서버 Secrets 에만 있음
//   node tools/fetch-kma-zones.mjs --check               두 파일이 서로 맞는지 확인만(테스트도 같은 검사)
// 키·토큰 값은 저장소에 적지 않는다.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const JSON_PATH = join(root, "data/kma-zones.json");
export const JS_PATH = join(root, "server/functions/_shared/kma-zones-data.js");

/** data/kma-zones.json 내용 → 함수용 JS 모듈 글 */
export function zonesModule(doc) {
  const rows = doc.zones.map((z) => `  [${JSON.stringify(z.prov)}, ${JSON.stringify(z.name)}, ${z.lat}, ${z.lon}]`).join(",\n");
  return `// 자동 생성 — 원본 data/kma-zones.json (node tools/fetch-kma-zones.mjs). 직접 고치지 말 것.
// 시·군·구 대표 좌표(앱 regions-kr 과 같음). 특보 구역 이름과 짝 짓는 데 씀.
export const ZONES_SOURCE = ${JSON.stringify(doc.source)};
export const ZONES = Object.freeze([
${rows}
].map(([prov, name, lat, lon]) => Object.freeze({ prov, name, lat, lon })));
`;
}

async function seedZones() {
  const { REGIONS_KR } = await import(pathToFileURL(join(root, "app/data/regions-kr.js")).href);
  return REGIONS_KR.map((r) => ({ prov: r.prov_ko, name: r.short_ko, lat: r.lat, lon: r.lon }));
}

async function fetchZonesDirect(key) {
  const { fcstZoneUrl, dataGoItems, parseZones } = await import(pathToFileURL(join(root, "server/functions/_shared/kma-alerts.js")).href);
  const all = [];
  for (let page = 1; page <= 10; page++) {
    const r = await fetch(fcstZoneUrl(key, page));
    const d = dataGoItems(await r.text());
    if (d.error) throw new Error("예보구역 받기 실패: " + d.error + (d.error === "not_approved" ? " (활용신청 승인 전이거나 키 오류)" : ""));
    all.push(...parseZones(d.items));
    if (all.length >= d.total || !d.items.length) break;
  }
  return all;
}
async function fetchZonesViaFunction(url, token) {
  const r = await fetch(url.replace(/\/$/, "") + "?job=zones", { headers: { "x-admin-token": token } });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.ok) throw new Error("alerts 함수 ?job=zones 실패: " + (j?.error || r.status));
  return j.zones;
}
/** 키가 있는 곳에서 예보구역 목록 받기 (KMA_KEY 또는 ALERTS_URL+ADMIN_TOKEN). 없으면 null */
export async function fetchFcstZones(env = process.env) {
  if (env.KMA_KEY) return fetchZonesDirect(env.KMA_KEY);
  if (env.ALERTS_URL && env.ADMIN_TOKEN) return fetchZonesViaFunction(env.ALERTS_URL, env.ADMIN_TOKEN);
  return null;
}

/** 한 줄에 구역 하나 (diff 보기 쉽게) */
export function docText(doc) {
  const head = { ...doc }; delete head.zones; delete head.fcstZones;
  const lines = (a) => (a.length ? "[\n" + a.map((x) => "  " + JSON.stringify(x)).join(",\n") + "\n ]" : "[]");
  const h = JSON.stringify(head, null, 1).replace(/\n}$/, "");
  return `${h},\n "zones": ${lines(doc.zones)},\n "fcstZones": ${lines(doc.fcstZones || [])}\n}\n`;
}
export function readDoc() { return existsSync(JSON_PATH) ? JSON.parse(readFileSync(JSON_PATH, "utf8")) : null; }
/** 두 파일이 맞는지 */
export function checkFiles() {
  const doc = readDoc();
  if (!doc) return "data/kma-zones.json 없음";
  if (!existsSync(JS_PATH) || readFileSync(JS_PATH, "utf8") !== zonesModule(doc)) return "kma-zones-data.js 가 data/kma-zones.json 과 다름 — node tools/fetch-kma-zones.mjs 실행";
  return null;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  if (process.argv.includes("--check")) { const e = checkFiles(); console.log(e || "예보구역 표: 맞음"); process.exit(e ? 1 : 0); }
  const old = readDoc();
  const zones = await seedZones();
  let fcstZones = old?.fcstZones || [], fcstAt = old?.fcstZonesAt || null;
  const got = await fetchFcstZones();
  if (got) { fcstZones = got; fcstAt = new Date().toISOString(); console.log(`예보구역 ${got.length}개 받음`); }
  else console.log("키 없음 — 시·군·구 표만 다시 만듦(예보구역 목록은 기존 것 유지)");
  const doc = {
    version: 1,
    note: "zones = 시·군·구 대표 좌표(app/data/regions-kr.js). fcstZones = 기상청_예보구역정보 getFcstZoneCd 원문(regId·regSp·regName). 좌표 없는 API라 이름으로 짝 지음.",
    source: fcstZones.length ? "regions-kr+fcstzone" : "regions-kr",
    fcstZonesAt: fcstAt,
    zones,
    fcstZones,
  };
  writeFileSync(JSON_PATH, docText(doc));
  writeFileSync(JS_PATH, zonesModule(doc));
  console.log(`쓴 파일: data/kma-zones.json (시·군·구 ${zones.length}) · server/functions/_shared/kma-zones-data.js → node tools/sync-shared.mjs`);
}
