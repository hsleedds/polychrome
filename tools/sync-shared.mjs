// server/functions/_shared/*.js 를 쓰는 함수 폴더에 그대로 복사한다(Edge Function 은 폴더 단위로 배포되므로).
// 원본은 _shared 하나뿐 — 함수 폴더의 복사본은 직접 고치지 말 것.
// 사용: node tools/sync-shared.mjs          (복사)
//       node tools/sync-shared.mjs --check  (확인만: 다르면 종료 코드 1, 테스트도 같은 검사를 함)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fns = join(root, "server/functions");
/** 함수 → 필요한 공용 파일 */
export const MAP = Object.freeze({
  kma: ["kma-mid.js"],
  collect: ["kma-mid.js", "daily-agg.js"],
  alerts: ["kma-alerts.js", "kma-mid.js", "kma-zones-data.js"], // HS 12-08 기상특보·태풍 (kma-zones-data.js 는 tools/fetch-kma-zones.mjs 가 만듦)
  roadwx: ["roadwx-core.js", "geo.js", "dgk.js"], // HS 12-08 CCTV 도로날씨 (stations.js 는 tools/build-road-cctv.mjs 가 만듦)
  obsnow: ["obsnow-core.js", "geo.js", "dgk.js", "asos-stations.js"], // HS 12-08 지금 관측(ASOS)
});
const HEAD = (f) => `// ⚠ 복사본 — 원본: server/functions/_shared/${f} (고친 뒤 node tools/sync-shared.mjs)\n`;

export function expected(f) { return HEAD(f) + readFileSync(join(fns, "_shared", f), "utf8"); }
/** 다른 복사본 목록 */
export function diffs() {
  const out = [];
  for (const [fn, files] of Object.entries(MAP)) for (const f of files) {
    const p = join(fns, fn, f);
    if (!existsSync(p) || readFileSync(p, "utf8") !== expected(f)) out.push(`${fn}/${f}`);
  }
  return out;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const d = diffs();
  if (process.argv.includes("--check")) { console.log(d.length ? "다름: " + d.join(", ") + " — node tools/sync-shared.mjs 실행 필요" : "공용 파일: 같음"); process.exit(d.length ? 1 : 0); }
  for (const x of d) { const [fn, f] = x.split("/"); writeFileSync(join(fns, fn, f), expected(f)); console.log("복사: " + x); }
  if (!d.length) console.log("공용 파일: 변경 없음");
}
