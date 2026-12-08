package com.pdfdich.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {

    private static final String HOST = "appassets.local";
    private static final String BASE = "https://" + HOST + "/";
    private static final int REQ_OPEN = 42;

    private WebView web;
    private Uri currentUri;
    private String currentName = "";
    private boolean pageReady = false;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final Handler main = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("pdfdich", MODE_PRIVATE);

        applyRotationLock(prefs.getBoolean("rotLock", false));

        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);

        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                return serve(u.getPath());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                // Link ngoài trong PDF -> mở bằng trình duyệt
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // JS tự hỏi Android.hasDocument() khi khởi động
                pageReady = true;
            }
        });

        handleIntent(getIntent());
        if (currentUri == null) {
            // Mở lại file gần nhất nếu còn quyền
            String last = prefs.getString("lastUri", null);
            if (last != null) {
                try {
                    Uri lu = Uri.parse(last);
                    getContentResolver().openInputStream(lu).close();
                    currentUri = lu;
                    currentName = prefs.getString("lastName", "PDF");
                } catch (Exception ignored) {}
            }
        }
        web.loadUrl(BASE + "viewer/index.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        if (pageReady && currentUri != null) notifyJsLoad();
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        Uri u = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            u = intent.getData();
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (u != null) setDocument(u, false);
    }

    private void setDocument(Uri u, boolean persistable) {
        currentUri = u;
        currentName = queryName(u);
        if (persistable) {
            try {
                getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                prefs.edit().putString("lastUri", u.toString()).putString("lastName", currentName).apply();
            } catch (Exception ignored) {}
        }
    }

    private void applyRotationLock(boolean lock) {
        setRequestedOrientation(lock ? ActivityInfo.SCREEN_ORIENTATION_LOCKED
                : ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
    }

    private void notifyJsLoad() {
        String js = "window.loadDocument && window.loadDocument(" + JSONObject.quote(currentName)
                + "," + JSONObject.quote(String.valueOf(System.currentTimeMillis())) + ")";
        web.evaluateJavascript(js, null);
    }

    private String queryName(Uri u) {
        String name = null;
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {}
        if (name == null) name = u.getLastPathSegment();
        return name == null ? "PDF" : name;
    }

    private WebResourceResponse serve(String path) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Cache-Control", "no-cache");
        try {
            if (path != null && path.startsWith("/doc.pdf")) {
                if (currentUri == null) return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, null);
                InputStream in = getContentResolver().openInputStream(currentUri);
                return new WebResourceResponse("application/pdf", null, 200, "OK", headers, in);
            }
            String p = path == null ? "" : path.replaceFirst("^/", "");
            if (p.contains("..")) return null;
            AssetManager am = getAssets();
            InputStream in = am.open(p);
            return new WebResourceResponse(mime(p), mime(p).startsWith("text") || p.endsWith(".mjs") ? "utf-8" : null,
                    200, "OK", headers, in);
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, null);
        }
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".ttf")) return "font/ttf";
        return "application/octet-stream";
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_OPEN && resultCode == RESULT_OK && data != null && data.getData() != null) {
            setDocument(data.getData(), true);
            notifyJsLoad();
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.handleBack ? window.handleBack() : false", value -> {
            if (!"true".equals(value)) MainActivity.super.onBackPressed();
        });
    }

    @Override
    protected void onDestroy() {
        pool.shutdownNow();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    // ---------------- Dịch ----------------

    private static String httpGet(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(10000);
        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36");
        int code = c.getResponseCode();
        if (code != 200) throw new Exception("HTTP " + code);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }

    /** Google Translate (endpoint miễn phí, không cần key). Kèm nghĩa từ điển nếu là 1 từ. */
    private static JSONObject translateGoogle(String text, String tl) throws Exception {
        String url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl="
                + URLEncoder.encode(tl, "UTF-8") + "&dt=t&dt=bd&dt=rm&dj=1&q=" + URLEncoder.encode(text, "UTF-8");
        JSONObject j = new JSONObject(httpGet(url));
        StringBuilder sb = new StringBuilder();
        String translit = "";
        JSONArray sentences = j.optJSONArray("sentences");
        if (sentences != null) {
            for (int i = 0; i < sentences.length(); i++) {
                JSONObject s = sentences.getJSONObject(i);
                if (s.has("trans")) sb.append(s.optString("trans"));
                else if (s.has("src_translit")) translit = s.optString("src_translit");
            }
        }
        JSONObject r = new JSONObject();
        r.put("text", sb.toString().trim());
        r.put("src", j.optString("src", ""));
        r.put("translit", translit);
        r.put("engine", "Google");
        JSONArray dict = new JSONArray();
        JSONArray d = j.optJSONArray("dict");
        if (d != null) {
            for (int i = 0; i < d.length(); i++) {
                JSONObject e = d.getJSONObject(i);
                JSONObject o = new JSONObject();
                o.put("pos", e.optString("pos", ""));
                JSONArray terms = e.optJSONArray("terms");
                JSONArray t2 = new JSONArray();
                if (terms != null) for (int k = 0; k < Math.min(8, terms.length()); k++) t2.put(terms.getString(k));
                o.put("terms", t2);
                dict.put(o);
            }
        }
        r.put("dict", dict);
        if (sb.length() == 0) throw new Exception("empty");
        return r;
    }

    /** Dự phòng: MyMemory (miễn phí, không cần key). */
    private static JSONObject translateMyMemory(String text, String tl, String srcGuess) throws Exception {
        String sl = (srcGuess == null || srcGuess.isEmpty() || srcGuess.equals(tl)) ? "en" : srcGuess;
        if (text.length() > 480) text = text.substring(0, 480);
        String url = "https://api.mymemory.translated.net/get?q=" + URLEncoder.encode(text, "UTF-8")
                + "&langpair=" + URLEncoder.encode(sl + "|" + tl, "UTF-8");
        JSONObject j = new JSONObject(httpGet(url));
        String t = j.getJSONObject("responseData").optString("translatedText", "");
        if (t.isEmpty()) throw new Exception("empty");
        JSONObject r = new JSONObject();
        r.put("text", t);
        r.put("src", sl);
        r.put("translit", "");
        r.put("engine", "MyMemory");
        r.put("dict", new JSONArray());
        return r;
    }

    private void jsCallback(String fn, String id, String payload) {
        main.post(() -> web.evaluateJavascript("window." + fn + "(" + JSONObject.quote(id) + "," + JSONObject.quote(payload) + ")", null));
    }

    private class Bridge {
        @JavascriptInterface
        public void openFile() {
            main.post(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("application/pdf");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                try {
                    startActivityForResult(i, REQ_OPEN);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Không mở được trình chọn file", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public boolean hasDocument() {
            return currentUri != null;
        }

        @JavascriptInterface
        public String documentName() {
            return currentName;
        }

        @JavascriptInterface
        public void translate(final String id, final String text, final String target, final String srcGuess) {
            pool.execute(() -> {
                try {
                    jsCallback("onTranslated", id, translateGoogle(text, target).toString());
                } catch (Exception e1) {
                    try {
                        jsCallback("onTranslated", id, translateMyMemory(text, target, srcGuess).toString());
                    } catch (Exception e2) {
                        jsCallback("onTranslateError", id, "Không dịch được. Kiểm tra kết nối mạng.");
                    }
                }
            });
        }

        @JavascriptInterface
        public void copy(String text) {
            main.post(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(ClipData.newPlainText("text", text));
                Toast.makeText(MainActivity.this, "Đã sao chép", Toast.LENGTH_SHORT).show();
            });
        }

        @JavascriptInterface
        public boolean isRotationLocked() {
            return prefs.getBoolean("rotLock", false);
        }

        @JavascriptInterface
        public void setRotationLock(final boolean lock) {
            prefs.edit().putBoolean("rotLock", lock).apply();
            main.post(() -> {
                applyRotationLock(lock);
                Toast.makeText(MainActivity.this, lock ? "Đã khóa xoay màn hình" : "Đã mở khóa xoay", Toast.LENGTH_SHORT).show();
            });
        }

        @JavascriptInterface
        public void toast(String msg) {
            main.post(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }
    }
}
