/* 시험판 오류 기록 (HS 12-07) — 화면 오류·처리 안 된 Promise 오류를 이 기기 localStorage에만 최근 20개 남긴다.
 * 어디로도 보내지 않는다(서버·분석 도구 없음). 설정 → 「최근 오류」에서 복사해 작업 창에 붙여 넣는다.
 * 안드로이드 앱이 죽은 기록(자바 오류)은 다음 실행 때 MainActivity가 RCErrLog.add({src:"android",…})로 넣는다.
 * index.html 맨 앞에서 일반 스크립트로 불러 가장 먼저 걸린다(UMD — 테스트는 module.exports로). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else { root.RCErrLog = api; api.install(root); }
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  const KEY = "rc.errlog.v1", MAX = 20;
  const ls = (st) => st || (() => { try { return root.localStorage; } catch { return null; } })();
  const cut = (s, n) => { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) + "…" : s; };
  // 주소에서 기기·위치가 드러날 수 있는 ?…는 빼고 파일 이름만
  const shortSrc = (f) => String(f || "").replace(/[?#].*$/, "").replace(/^https?:\/\/[^/]+\//, "");

  function list(st) {
    try { const a = JSON.parse(ls(st)?.getItem(KEY) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
  }
  function save(a, st) { try { ls(st)?.setItem(KEY, JSON.stringify(a.slice(-MAX))); } catch { /* 저장 공간 없음 */ } }

  /** e: {msg, src?, stack?, t?, v?, hash?} — 같은 오류가 연달아 나면 횟수(n)만 올림 */
  function add(e, st) {
    const a = list(st), msg = cut(e && e.msg || "(내용 없음)", 300), src = cut(e && e.src || "", 160);
    const last = a[a.length - 1];
    if (last && last.msg === msg && last.src === src) { last.n = (last.n || 1) + 1; last.t = e.t || new Date().toISOString(); save(a, st); return a; }
    const ver = e && e.v != null ? e.v : (root.RC_VERSION || "");
    const ua = String(root.navigator && root.navigator.userAgent || "").match(/RainCatchAndroid\/(\S+)/);
    a.push({
      t: e && e.t || new Date().toISOString(), msg, src,
      v: ver + (ua ? " · android " + ua[1] : ""),
      hash: cut(e && e.hash != null ? e.hash : (root.location && root.location.hash || ""), 80),
      stack: cut(e && e.stack || "", 1500),
    });
    save(a, st); return a;
  }
  function clear(st) { try { ls(st)?.removeItem(KEY); } catch { /* */ } }

  /** 작업 창에 붙여 넣을 글 */
  function format(a) {
    return (a || []).map((e, i) => `#${i + 1} ${e.t}${e.n > 1 ? ` (×${e.n})` : ""} [${e.v || "-"}] ${e.hash || ""}\n${e.msg}${e.src ? `\n@ ${e.src}` : ""}${e.stack ? `\n${e.stack}` : ""}`).join("\n\n");
  }

  function install(w) {
    if (!w || !w.addEventListener || w.__rcErrInstalled) return;
    w.__rcErrInstalled = true;
    w.addEventListener("error", (ev) => {
      if (!ev) return;
      const el = ev.target;
      if (el && el !== w && (el.src || el.href)) { // 그림·스크립트 못 불러옴
        add({ msg: "불러오기 실패 " + (el.tagName || "").toLowerCase(), src: shortSrc(el.src || el.href) });
        return;
      }
      add({ msg: ev.message || String(ev.error || "error"), src: ev.filename ? `${shortSrc(ev.filename)}:${ev.lineno || 0}:${ev.colno || 0}` : "", stack: ev.error && ev.error.stack });
    }, true);
    w.addEventListener("unhandledrejection", (ev) => {
      const r = ev && ev.reason;
      add({ msg: "Promise: " + (r && r.message || String(r)), src: "", stack: r && r.stack });
    });
  }

  return { KEY, MAX, list, add, clear, format, install };
});
