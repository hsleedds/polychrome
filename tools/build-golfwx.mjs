// server/functions/golfwx/core.js 를 index.ts 의 표시 사이에 그대로 끼워 넣는다(한 파일 배포용).
// 사용: node tools/build-golfwx.mjs        (확인만: --check → 다르면 종료 코드 1)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "server/functions/golfwx");
export const START = "// <<< core.js (tools/build-golfwx.mjs 가 채움) >>>\n";
export const END = "// <<< /core.js >>>";

export function inline(indexSrc, coreSrc) {
  const a = indexSrc.indexOf(START), b = indexSrc.indexOf(END);
  if (a < 0 || b < a) throw new Error("golfwx index.ts: 표시(<<< core.js >>>)를 찾지 못함");
  return indexSrc.slice(0, a + START.length) + coreSrc.replace(/\n*$/, "\n") + indexSrc.slice(b);
}
export function extract(indexSrc) {
  const a = indexSrc.indexOf(START), b = indexSrc.indexOf(END);
  if (a < 0 || b < a) return null;
  return indexSrc.slice(a + START.length, b);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const idx = readFileSync(join(dir, "index.ts"), "utf8"), core = readFileSync(join(dir, "core.js"), "utf8");
  const next = inline(idx, core);
  if (process.argv.includes("--check")) { console.log(next === idx ? "golfwx: 같음" : "golfwx: 다름 — node tools/build-golfwx.mjs 실행 필요"); process.exit(next === idx ? 0 : 1); }
  if (next !== idx) { writeFileSync(join(dir, "index.ts"), next); console.log("golfwx index.ts 갱신"); } else console.log("golfwx: 변경 없음");
}
