// RainCatch 가상 시험대 (HS 12-15). 실제 크롬으로 앱을 띄우고, 바깥 서비스는 tools/qa/mock.mjs 의 가짜 응답으로 바꾼다.
// 사용:  node tools/qa/run.mjs shots [out폴더]      — 주요 화면을 갤럭시·아이폰 × 밝게·어둡게로 찍고 오류를 모음
//        import { open } from "./run.mjs"           — 다른 시나리오 스크립트에서 page 를 받아 직접 조작
// 장소 색인 조각은 QA_PLACES 폴더(기본 /home/claude/qa/places, `places-data` 가지 kr/ 를 받아 둔 것)에서 준다.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as M from "./mock.mjs";

const require = createRequire("/opt/npm-tools/node_modules/");
const { chromium } = require("playwright");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PLACES = process.env.QA_PLACES || "/home/claude/qa/places";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webmanifest": "application/manifest+json" };

export const DEVICES = {
  galaxy: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" },
  iphone: { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" },
};

let server, base;
export async function serve() {
  if (base) return base;
  server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    let f = path.join(ROOT, decodeURIComponent(u.pathname));
    if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end("nf"); }
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/index.html`;
  return base;
}

const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });

/** 바깥 요청 → 가짜 응답. opts.flags: app_config 덮어쓰기, opts.offline: 모든 바깥 요청 실패, opts.slow: 지연 ms */
export async function wire(context, opts = {}, log) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (route) => {
    const u = new URL(route.request().url());
    const h = u.hostname;
    if (opts.slow) await new Promise((r) => setTimeout(r, opts.slow));
    if (opts.offline) { log.mocked.push("offline " + h); return route.abort("internetdisconnected"); }
    try {
      if (h === "api.open-meteo.com") return json(route, M.openMeteo(u));
      if (h === "air-quality-api.open-meteo.com") return json(route, M.openMeteo(u));
      if (h === "geocoding-api.open-meteo.com") return json(route, M.geocoding(u));
      if (h.endsWith("supabase.co")) {
        if (u.pathname.includes("/rest/v1/app_config")) return json(route, M.appConfig(opts.flags));
        if (u.pathname.endsWith("/functions/v1/kma")) return json(route, M.kma(u));
        log.unmocked.push(u.pathname); return json(route, { ok: false, error: "qa_not_mocked" }, 503);
      }
      if (h === "cdn.jsdelivr.net" && u.pathname.includes("@places-data/kr/")) {
        const b = M.placesFile(PLACES, u.pathname.split("@places-data/kr/")[1]);
        return b ? route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: b }) : route.fulfill({ status: 404, body: "" });
      }
      if (h === "earthquake.usgs.gov") return json(route, M.quakes());
      if (h === "services.swpc.noaa.gov") return json(route, u.pathname.includes("k-index") ? M.kpForecast() : M.ovation());
      if (/tile|s3\.amazonaws|openstreetmap/.test(h) && /\.(png|jpg|webp)/.test(u.pathname)) return route.fulfill({ status: 200, contentType: "image/png", body: M.PNG1 });
      log.unmocked.push(h + u.pathname.slice(0, 60));
      return route.abort("blockedbyclient");
    } catch (e) { log.errors.push("mock " + h + " " + e.message); return route.abort("failed"); }
  });
}

/** 앱 열기 → { browser, context, page, log }. opts: device(galaxy|iphone) · theme(light|dark) · lang · state(localStorage 덮어쓰기) · hash · flags · offline */
export async function open(opts = {}) {
  const url = await serve();
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const dev = DEVICES[opts.device || "galaxy"];
  const context = await browser.newContext({ ...dev, locale: opts.locale || "ko-KR", timezoneId: "Asia/Seoul", colorScheme: opts.theme || "light",
    geolocation: opts.geo || { latitude: 37.5665, longitude: 126.978 }, permissions: opts.noGeo ? [] : ["geolocation"] });
  const log = { console: [], errors: [], unmocked: [], mocked: [] };
  await wire(context, opts, log);
  if (opts.state) await context.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); }, opts.state);
  const page = await context.newPage();
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) log.console.push(`${m.type()}: ${m.text()}`.slice(0, 300)); });
  page.on("pageerror", (e) => log.errors.push("pageerror: " + String(e.message || e).slice(0, 300)));
  await page.goto(url + (opts.hash || "#/weather"));
  await page.waitForTimeout(opts.wait ?? 4500); // 시작 화면 3.5초 + 불러오기
  return { browser, context, page, log, url };
}
export async function go(page, hash, wait = 1800) { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(wait); }

const SCREENS = [
  ["weather", "#/weather"], ["detail", "#/city/kr-11110"], ["day-thu", null], ["add", "#/add"], ["settings", "#/settings"],
  ["shoot", "#/shoot"], ["forecast", "#/shoot/forecast"], ["line", "#/shoot/line"], ["silhouette", "#/shoot/silhouette"],
  ["aurora", "#/aurora"], ["drone", "#/shoot/drone"], ["quake", "#/shoot/quake"], ["accuracy", "#/accuracy"],
];

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) && process.argv[2] === "shots") {
  const out = process.argv[3] || "/home/claude/qa/shots";
  fs.mkdirSync(out, { recursive: true });
  const report = {};
  for (const device of ["galaxy", "iphone"]) for (const theme of ["light", "dark"]) {
    const { browser, page, log } = await open({ device, theme });
    for (const [name, hash] of SCREENS) {
      let h = hash;
      if (name === "day-thu") { const d = new Date(Date.now() + 9 * 3600e3 + 3 * 864e5).toISOString().slice(0, 10); h = `#/city/kr-11110/day/${d}`; }
      await go(page, h, name === "silhouette" || name === "aurora" ? 3500 : 2200);
      const f = `${out}/${device}-${theme}-${name}.png`;
      await page.screenshot({ path: f, fullPage: true });
    }
    report[`${device}-${theme}`] = log;
    await browser.close();
  }
  fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
  const all = Object.values(report);
  console.log("pageerrors:", all.flatMap((l) => l.errors).length, "console:", all.flatMap((l) => l.console).length, "unmocked:", [...new Set(all.flatMap((l) => l.unmocked))].join(" | "));
  server.close();
}
