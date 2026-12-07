// 기상청 CCTV 도로날씨 지점 목록 만들기 → data/road-cctv.json + server/functions/roadwx/stations.js
// 사용:
//   node tools/build-road-cctv.mjs <파일.csv> ["출처 설명"]   CSV → 두 파일 갱신
//     CSV = 기상청 API허브 cctv_ana_info.php 결과(TM,EQP_ID,STN_NM,LAT,LON,…) 또는 id,name,lat,lon[,road]
//   node tools/build-road-cctv.mjs                         data/road-cctv.json → stations.js 만 다시 씀
//   node tools/build-road-cctv.mjs --check                  stations.js 가 json 과 같은지(테스트도 같은 검사)
// API허브 키(KMA_HUB_KEY)가 서버에 있으면 roadwx 는 이 목록 없이도 동작한다(API허브가 위경도를 함께 줌).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { stationsFromCsv } from "../server/functions/_shared/roadwx-core.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const JSON_P = join(root, "data/road-cctv.json"), JS_P = join(root, "server/functions/roadwx/stations.js");

export function stationsJs(list) {
  return "// ⚠ 자동 생성 — 원본: data/road-cctv.json (node tools/build-road-cctv.mjs)\n" +
    "// 기상청 CCTV 도로날씨 지점 [{id, name, lat, lon, road}] — 공공데이터포털 길(KMA_KEY)에서 가까운 CCTV를 고를 때 씀\n" +
    `export const ROAD_CCTV = Object.freeze(${JSON.stringify(list)});\n`;
}
export const readList = () => JSON.parse(readFileSync(JSON_P, "utf8")).stations || [];

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const arg = process.argv[2];
  if (arg === "--check") {
    const same = readFileSync(JS_P, "utf8") === stationsJs(readList());
    console.log(same ? "roadwx stations.js: 같음" : "다름 — node tools/build-road-cctv.mjs 실행 필요");
    process.exit(same ? 0 : 1);
  }
  if (arg) {
    const list = stationsFromCsv(readFileSync(arg, "utf8"));
    if (!list.length) { console.error("CSV에서 지점을 하나도 못 읽음"); process.exit(1); }
    const j = JSON.parse(readFileSync(JSON_P, "utf8"));
    j.stations = list; j.updated = new Date().toISOString().slice(0, 10); j.source = process.argv[3] || j.source || "기상청";
    writeFileSync(JSON_P, JSON.stringify(j, null, 2) + "\n");
    console.log(`지점 ${list.length}곳 → data/road-cctv.json`);
  }
  writeFileSync(JS_P, stationsJs(readList()));
  console.log("→ server/functions/roadwx/stations.js");
}
