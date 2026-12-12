// Dial TV for Fire TV / Android TV: a full-screen WebView around the same web app as the desktop and
// iPad versions. The page is served from the APK's assets at https://appassets.androidplatform.net,
// which also relays playlist/guide downloads at /p/<scheme>/<host>/<path> (see Relay.java).
// Streams play directly from the provider (mpegts.js / hls.js over MSE in the WebView).
package com.dialtv.player;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public class MainActivity extends Activity {
  static final String HOST = "appassets.androidplatform.net";
  static final String ORIGIN = "https://" + HOST;
  private static final String START = ORIGIN + "/index.html";
  /** Tells the web app it runs in the TV shell (src/lib/net.ts#shell, src/lib/tv.ts). */
  private static final String SHELL_JS = "window.dialShell = { platform: 'android-tv' };";

  private FrameLayout root;
  private WebView web;
  private WebViewAssetLoader assets;
  /** False when the WebView can't add document-start scripts: index.html then gets SHELL_JS inlined. */
  private boolean docStartScript;
  private View fullscreenView;
  private WebChromeClient.CustomViewCallback fullscreenCallback;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    requestWindowFeature(Window.FEATURE_NO_TITLE);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        | WindowManager.LayoutParams.FLAG_FULLSCREEN
        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
    hideSystemUi();

    if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

    root = new FrameLayout(this);
    root.setBackgroundColor(Color.BLACK);
    web = new WebView(this);
    web.setBackgroundColor(Color.BLACK);
    web.setLayerType(View.LAYER_TYPE_HARDWARE, null);
    web.setFocusable(true);
    web.setFocusableInTouchMode(true);
    root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(root);

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true); // localStorage; IndexedDB is always on with JavaScript
    s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW); // provider streams redirect to plain http IPs
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setSupportMultipleWindows(false); // window.open → shouldOverrideUrlLoading → another app
    s.setUseWideViewPort(true);
    s.setLoadWithOverviewMode(false);
    s.setSupportZoom(false);
    s.setBuiltInZoomControls(false);
    s.setUserAgentString(s.getUserAgentString() + " DialTV-AndroidTV");

    WebViewAssetLoader.AssetsPathHandler files = new WebViewAssetLoader.AssetsPathHandler(this);
    assets = new WebViewAssetLoader.Builder()
        .setDomain(HOST)
        .addPathHandler("/", path -> {
          if (path.isEmpty() || path.equals("index.html")) return indexHtml(files);
          return files.handle("web/" + path);
        })
        .build();

    docStartScript = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
    if (docStartScript) {
      try {
        WebViewCompat.addDocumentStartJavaScript(web, SHELL_JS, Collections.singleton(ORIGIN));
      } catch (RuntimeException e) {
        docStartScript = false;
      }
    }

    web.setWebViewClient(new ShellClient());
    web.setWebChromeClient(new ShellChrome());

    if (state != null) web.restoreState(state);
    if (web.getUrl() == null) web.loadUrl(START);
    web.requestFocus();
  }

  /** index.html, with the shell flag inlined first when document-start scripts aren't available. */
  private WebResourceResponse indexHtml(WebViewAssetLoader.AssetsPathHandler files) {
    if (docStartScript) return files.handle("web/index.html");
    try (InputStream in = getAssets().open("web/index.html")) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
      String html = out.toString("UTF-8");
      String tag = "<script>" + SHELL_JS + "</script>";
      int head = html.indexOf("<head>");
      html = head >= 0 ? html.substring(0, head + 6) + tag + html.substring(head + 6) : tag + html;
      return new WebResourceResponse("text/html", "utf-8", new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
    } catch (IOException e) {
      return null;
    }
  }

  private void hideSystemUi() {
    getWindow().getDecorView().setSystemUiVisibility(
        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    if (hasFocus) hideSystemUi();
  }

  // ── Remote keys ────────────────────────────────────────────────────────────────────────────────

  @Override
  public boolean dispatchKeyEvent(KeyEvent e) {
    int code = e.getKeyCode();
    if (code == KeyEvent.KEYCODE_BACK) {
      if (e.getAction() == KeyEvent.ACTION_UP && !e.isCanceled()) goBack();
      return true;
    }
    String key = pageKey(code);
    if (key != null) {
      if (e.getAction() == KeyEvent.ACTION_DOWN) {
        web.evaluateJavascript("window.dialTvKey && window.dialTvKey('" + key + "')", null);
      }
      return true;
    }
    return super.dispatchKeyEvent(e);
  }

  /** Media and TV keys → the app's keyboard shortcuts. D-pad, Enter and digits reach the page as-is. */
  private static String pageKey(int code) {
    switch (code) {
      case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
      case KeyEvent.KEYCODE_MEDIA_PLAY:
      case KeyEvent.KEYCODE_MEDIA_PAUSE:
        return "k";
      case KeyEvent.KEYCODE_CHANNEL_UP:
      case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
        return "PageUp";
      case KeyEvent.KEYCODE_CHANNEL_DOWN:
      case KeyEvent.KEYCODE_MEDIA_NEXT:
        return "PageDown";
      case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
        return "ArrowRight";
      case KeyEvent.KEYCODE_MEDIA_REWIND:
        return "ArrowLeft";
      case KeyEvent.KEYCODE_GUIDE:
        return "g";
      case KeyEvent.KEYCODE_INFO:
        return "b";
      case KeyEvent.KEYCODE_LAST_CHANNEL:
        return "l";
      case KeyEvent.KEYCODE_SEARCH:
        return "ctrl+k";
      default:
        return null;
    }
  }

  /** Back: leave video fullscreen, else let the page close a dialog / go back; exit only from Home. */
  private void goBack() {
    if (fullscreenView != null) {
      exitFullscreen();
      return;
    }
    web.evaluateJavascript("(window.dialTvBack ? window.dialTvBack() : 'exit')", result -> {
      if (result == null || result.equals("null") || result.contains("exit")) finish();
    });
  }

  @SuppressWarnings("deprecation")
  @Override
  public void onBackPressed() {
    goBack(); // touch devices / gesture back
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────────────────────────

  @Override
  protected void onPause() {
    super.onPause();
    web.onPause();
  }

  @Override
  protected void onResume() {
    super.onResume();
    web.onResume();
    hideSystemUi();
  }

  @Override
  protected void onStop() {
    super.onStop();
    // Home / another app: stop the picture and sound (press play to continue when back).
    web.evaluateJavascript("document.querySelectorAll('video').forEach(function (v) { v.pause(); })", null);
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  @Override
  protected void onDestroy() {
    if (web != null) {
      root.removeView(web);
      web.destroy();
    }
    super.onDestroy();
  }

  private void exitFullscreen() {
    if (fullscreenView == null) return;
    root.removeView(fullscreenView);
    fullscreenView = null;
    web.setVisibility(View.VISIBLE);
    if (fullscreenCallback != null) fullscreenCallback.onCustomViewHidden();
    fullscreenCallback = null;
    web.requestFocus();
  }

  // ── WebView clients ────────────────────────────────────────────────────────────────────────────

  private final class ShellClient extends WebViewClient {
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
      Uri u = req.getUrl();
      if (!HOST.equals(u.getHost())) return null; // streams, logos, APIs go straight to the network
      String path = u.getEncodedPath();
      if (path != null && path.startsWith("/p/")) return Relay.fetch(u, req.getMethod(), req.getRequestHeaders());
      WebResourceResponse r = assets.shouldInterceptRequest(u);
      return r != null ? r : Relay.text(404, "Not Found", "Not found");
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
      Uri u = req.getUrl();
      if (HOST.equals(u.getHost())) return false;
      String scheme = u.getScheme();
      if ("http".equals(scheme) || "https".equals(scheme)) {
        // Links (sportsbooks, sources) open in another app if the device has one; the shell stays put.
        try {
          startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) {
          // No browser on this TV.
        }
      }
      return true;
    }

    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
      // The page's process was killed (memory): rebuild instead of crashing the app.
      recreate();
      return true;
    }
  }

  private final class ShellChrome extends WebChromeClient {
    @Override
    public void onShowCustomView(View view, CustomViewCallback callback) {
      if (fullscreenView != null) {
        callback.onCustomViewHidden();
        return;
      }
      fullscreenView = view;
      fullscreenCallback = callback;
      root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
      web.setVisibility(View.INVISIBLE);
      view.setFocusable(true);
      view.requestFocus();
      hideSystemUi();
    }

    @Override
    public void onHideCustomView() {
      exitFullscreen();
    }

    /** No grey "play" poster before a video starts. */
    @Override
    public Bitmap getDefaultVideoPoster() {
      return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
    }
  }

}
