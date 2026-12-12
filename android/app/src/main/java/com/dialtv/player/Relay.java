// The download relay at https://appassets.androidplatform.net/p/<scheme>/<host>/<path>?<query>
// (src/lib/net.ts#viaShell). Playlists and guides load from any host this way: the request is made here
// with a VLC User-Agent, redirects are followed (also http <-> https), and the body streams back to the
// page with the upstream status and content type plus Access-Control-Allow-Origin: *.
// Same idea as the iPad shell's LocalServer.swift. Runs on the WebView's network thread.
package com.dialtv.player;

import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Relay {
  private static final String UA = "VLC/3.0.21 LibVLC/3.0.21";
  private static final int MAX_REDIRECTS = 8;
  private static final Pattern HOST = Pattern.compile("^[A-Za-z0-9.\\-\\[\\]:%_]+$");
  private static final Pattern CHARSET = Pattern.compile("charset=\"?([^\";\\s]+)", Pattern.CASE_INSENSITIVE);

  private Relay() {}

  static WebResourceResponse fetch(Uri uri, String method, Map<String, String> reqHeaders) {
    if (!"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) {
      return text(405, "Method Not Allowed", "Method not allowed");
    }
    // /p/<scheme>/<host>/<rest> (encoded path, so the upstream gets the bytes the page asked for)
    String rest = uri.getEncodedPath().substring(3);
    int s1 = rest.indexOf('/');
    if (s1 <= 0) return text(400, "Bad Request", "Bad request");
    String scheme = rest.substring(0, s1).toLowerCase(Locale.ROOT);
    String after = rest.substring(s1 + 1);
    int hostEnd = after.indexOf('/');
    String host = hostEnd < 0 ? after : after.substring(0, hostEnd);
    String tail = hostEnd < 0 ? "" : after.substring(hostEnd);
    if (!(scheme.equals("http") || scheme.equals("https")) || host.isEmpty() || !HOST.matcher(host).matches()) {
      return text(400, "Bad Request", "Bad request");
    }
    String query = uri.getEncodedQuery();
    String target = scheme + "://" + host + (tail.isEmpty() ? "/" : tail) + (query != null ? "?" + query : "");

    HttpURLConnection conn = null;
    try {
      URL url = new URL(target);
      String range = header(reqHeaders, "Range");
      for (int hop = 0; ; hop++) {
        conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false); // followed below, including http <-> https
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestMethod(method.toUpperCase(Locale.ROOT));
        conn.setRequestProperty("User-Agent", UA);
        conn.setRequestProperty("Accept", "*/*");
        if (range != null) conn.setRequestProperty("Range", range);
        int code = conn.getResponseCode();
        if (code >= 300 && code < 400 && code != 304) {
          String loc = conn.getHeaderField("Location");
          conn.disconnect();
          if (loc == null || hop >= MAX_REDIRECTS) return text(502, "Bad Gateway", "Too many redirects");
          url = new URL(url, loc);
          String p = url.getProtocol();
          if (!p.equals("http") && !p.equals("https")) return text(502, "Bad Gateway", "Bad redirect");
          continue;
        }
        return respond(conn, code);
      }
    } catch (IOException | RuntimeException e) {
      if (conn != null) conn.disconnect();
      return text(502, "Bad Gateway", "Download failed");
    }
  }

  private static WebResourceResponse respond(HttpURLConnection conn, int code) throws IOException {
    String type = conn.getContentType();
    String mime = "application/octet-stream";
    String charset = null;
    if (type != null && !type.isEmpty()) {
      int semi = type.indexOf(';');
      mime = (semi >= 0 ? type.substring(0, semi) : type).trim();
      Matcher m = CHARSET.matcher(type);
      if (m.find()) charset = m.group(1);
    }
    InputStream body;
    if (code >= 400) body = conn.getErrorStream();
    else body = conn.getInputStream();
    if (body == null) body = new ByteArrayInputStream(new byte[0]);
    final HttpURLConnection c = conn;
    InputStream stream = new FilterInputStream(body) {
      @Override
      public void close() throws IOException {
        try { super.close(); } finally { c.disconnect(); } // page went away / channel change: stop the download
      }
    };

    Map<String, String> headers = cors();
    String cr = conn.getHeaderField("Content-Range");
    if (cr != null) headers.put("Content-Range", cr);
    String len = conn.getHeaderField("Content-Length");
    // HttpURLConnection un-gzips transparently; the length then no longer matches, so only pass it otherwise.
    if (len != null && conn.getHeaderField("Content-Encoding") == null) headers.put("Content-Length", len);

    // WebResourceResponse refuses 3xx codes and empty reason phrases.
    int status = code < 100 || code > 599 || (code >= 300 && code < 400) ? 502 : code;
    String reason = conn.getResponseMessage();
    if (reason == null || reason.trim().isEmpty()) reason = status == 200 ? "OK" : status == 206 ? "Partial Content" : "Status " + status;
    return new WebResourceResponse(mime, charset, status, reason, headers, stream);
  }

  static WebResourceResponse text(int code, String reason, String body) {
    return new WebResourceResponse("text/plain", "utf-8", code, reason, cors(),
        new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
  }

  private static Map<String, String> cors() {
    Map<String, String> h = new HashMap<>();
    h.put("Access-Control-Allow-Origin", "*");
    h.put("Access-Control-Expose-Headers", "*");
    h.put("Cache-Control", "no-store");
    return h;
  }

  private static String header(Map<String, String> headers, String name) {
    if (headers == null) return null;
    for (Map.Entry<String, String> e : headers.entrySet()) {
      if (e.getKey() != null && e.getKey().equalsIgnoreCase(name)) return e.getValue();
    }
    return null;
  }
}
