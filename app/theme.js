/* 화면 밝기 선택(HS 12-13): auto = 폰 설정 따름 · light · dark.
 * CSS의 @media (prefers-color-scheme: dark) 규칙을 그대로 쓰고, 고른 값에 따라 그 규칙의 조건만 바꿈
 * (dark → 항상 켬, light → 항상 끔, auto → 원래 조건). 스타일 파일을 두 벌 만들지 않아도 됨. */
const DARK = "(prefers-color-scheme: dark)";
const tagged = new WeakSet();
function eachDarkRule(fn) {
  for (const sh of Array.from(document.styleSheets || [])) {
    let rules; try { rules = sh.cssRules; } catch { continue; } // 다른 도메인 스타일은 건너뜀
    for (const r of Array.from(rules || [])) {
      if (!r.media) continue;
      const txt = r.media.mediaText || "";
      if (tagged.has(r) || txt.includes("prefers-color-scheme: dark")) { tagged.add(r); fn(r); }
    }
  }
}
export function applyTheme(theme) {
  const m = theme === "dark" ? "all" : theme === "light" ? "not all" : DARK;
  eachDarkRule((r) => { try { r.media.mediaText = m; } catch { /* */ } });
  const root = document.documentElement;
  root.dataset.theme = theme || "auto";
  root.style.colorScheme = theme === "dark" ? "dark" : theme === "light" ? "light" : "light dark";
  const isDark = theme === "dark" || (theme !== "light" && matchMedia?.(DARK).matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? "#0e0f11" : "#f7f6f2");
}
// 「폰 설정 따름」일 때 앱을 켠 채로 폰 테마를 바꾸면 위쪽 상태 표시줄 색도 따라가게(12-15 가상 시험)
try {
  matchMedia(DARK).addEventListener("change", () => { const th = document.documentElement.dataset.theme; if (!th || th === "auto") applyTheme("auto"); });
} catch { /* 오래된 브라우저 */ }
