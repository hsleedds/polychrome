package net.raincatch.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

import androidx.webkit.WebViewAssetLoader;

/**
 * RainCatch 안드로이드 시험판: 웹앱(index.html·app·core·data)을 앱 안에 넣고
 * https://appassets.androidplatform.net/ 주소로 열어 ES 모듈·fetch가 그대로 동작하게 한다.
 * 다른 주소(네이버 검색·유튜브·기관 사이트)는 휴대폰 브라우저로 연다.
 * 시험판 오류 기록: 앱이 죽으면(자바 오류) 앱 전용 저장소 crash.txt에 남기고, 다음 실행 때 화면이 뜨면
 * 웹앱 오류 기록(app/errlog.js, 출처 "android")으로 옮긴 뒤 파일을 지운다. 어디로도 보내지 않는다.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/index.html";
    private static final int REQ_LOC = 7;

    private WebView web;
    private WebViewAssetLoader loader;
    private String geoOrigin;
    private GeolocationPermissions.Callback geoCallback;
    private static final String CRASH_FILE = "crash.txt";
    private boolean crashInjected = false;
    private static boolean crashHandlerSet = false; // 화면이 다시 만들어져도 한 번만 건다

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        installCrashHandler();
        loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " RainCatchAndroid/" + versionName());

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                openOutside(u);
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                injectLastCrash(v);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                if (hasLocation()) {
                    cb.invoke(origin, true, false);
                } else {
                    geoOrigin = origin;
                    geoCallback = cb;
                    requestPermissions(new String[]{
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOC);
                }
            }

            // target="_blank" 링크: 임시 WebView로 주소만 받아 바깥 브라우저로 연다.
            @Override
            public boolean onCreateWindow(WebView v, boolean dialog, boolean user, Message msg) {
                WebView tmp = new WebView(MainActivity.this);
                tmp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView t, WebResourceRequest r) {
                        Uri u = r.getUrl();
                        if (HOST.equals(u.getHost())) web.loadUrl(u.toString());
                        else openOutside(u);
                        t.destroy();
                        return true;
                    }
                });
                WebView.WebViewTransport tr = (WebView.WebViewTransport) msg.obj;
                tr.setWebView(tmp);
                msg.sendToTarget();
                return true;
            }
        });

        if (state != null) web.restoreState(state);
        else web.loadUrl(START);
    }

    /* ---------- 시험판 오류 기록 ---------- */
    private String versionName() {
        try {
            String n = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return n == null ? "test" : n.replace(' ', '_');
        } catch (Exception e) {
            return "test";
        }
    }

    private void installCrashHandler() {
        if (crashHandlerSet) return;
        crashHandlerSet = true;
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        final File f = new File(getFilesDir(), CRASH_FILE);
        final String ver = versionName();
        Thread.setDefaultUncaughtExceptionHandler((thread, ex) -> {
            try {
                StringWriter sw = new StringWriter();
                ex.printStackTrace(new PrintWriter(sw));
                SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
                iso.setTimeZone(TimeZone.getTimeZone("UTC"));
                JSONObject o = new JSONObject();
                o.put("t", iso.format(new Date()));
                o.put("msg", String.valueOf(ex));
                o.put("thread", thread.getName());
                o.put("v", ver);
                String st = sw.toString();
                o.put("stack", st.length() > 4000 ? st.substring(0, 4000) : st);
                try (FileOutputStream out = new FileOutputStream(f, false)) {
                    out.write(o.toString().getBytes(StandardCharsets.UTF_8));
                }
            } catch (Throwable ignored) {
            }
            if (prev != null) prev.uncaughtException(thread, ex);
            else {
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(10);
            }
        });
    }

    /** 지난번에 죽은 기록이 있으면 웹앱 오류 기록으로 넣고 파일을 지운다(화면이 처음 뜰 때 한 번) */
    private void injectLastCrash(WebView v) {
        if (crashInjected) return;
        crashInjected = true;
        File f = new File(getFilesDir(), CRASH_FILE);
        if (!f.exists()) return;
        try {
            byte[] buf = new byte[(int) Math.min(f.length(), 16384)];
            int n;
            try (FileInputStream in = new FileInputStream(f)) {
                n = in.read(buf);
            }
            String raw = n > 0 ? new String(buf, 0, n, StandardCharsets.UTF_8) : "";
            JSONObject o;
            try {
                o = new JSONObject(raw);
            } catch (Exception e) {
                o = new JSONObject();
                o.put("msg", "앱 종료(기록 읽기 실패)");
                o.put("stack", raw);
            }
            String js = "(function(){var o=" + o.toString() + ";if(window.RCErrLog)RCErrLog.add({src:'android',"
                    + "msg:'앱이 멈춤(안드로이드): '+(o.msg||''),stack:(o.thread?('thread '+o.thread+'\\n'):'')+(o.stack||''),"
                    + "t:o.t,v:o.v?('android '+o.v):undefined});})();";
            v.evaluateJavascript(js, null);
        } catch (Exception ignored) {
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private boolean hasLocation() {
        return Build.VERSION.SDK_INT < 23
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code == REQ_LOC && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocation(), false);
            geoCallback = null;
        }
    }

    private void openOutside(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) {
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    // 뒤로 키: 웹 기록이 있으면 한 칸 뒤로, 없으면 앱 닫기.
    // 안드로이드 13(API 33)+ 는 새 방식(OnBackInvokedCallback, 출시 때 targetSdk 35에서 필요), 그 아래는 onBackPressed(12-15 가상 시험)
    private void handleBack() {
        if (web != null && web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    public void onBackPressed() { handleBack(); }
}
