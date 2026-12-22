package com.syncstream.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.UiModeManager;
import android.content.DialogInterface;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.TextView;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * A thin native shell around the web UI bundled in assets/app, for TVs, phones and desktops
 * (Samsung DeX). The page picks a remote or a touch/mouse/keyboard interface from getDeviceType().
 *
 * The UI is served under "<server origin>/__app__/", answered here from the APK.
 * That keeps the pages same-origin with the SyncStream server, so /api, /proxy
 * and socket.io work without any change (or CORS setup) on the server.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "syncstream";
    private static final String KEY_SERVER = "server_url";
    private static final String PREFIX = "/__app__/";
    /** Origin of the setup screen, used before any server is known. Never hits the network. */
    private static final String SETUP_ORIGIN = "https://setup.syncstream.invalid";

    private WebView web;
    private SharedPreferences prefs;
    private boolean tv;
    private String forcedDevice; // debug builds only, to test one kind of device on another

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        forcedDevice = debuggable ? getIntent().getStringExtra("device") : null;
        tv = "tv".equals(forcedDevice) || (forcedDevice == null && isTelevision());
        if (tv) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        }

        web = new WebView(this);
        web.setBackgroundColor(0xFF0F172A);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // The TV page is laid out 1280 wide and scaled to the screen. Elsewhere the page must follow
        // the window as it is resized (DeX, split screen), which a wide viewport does not do.
        s.setUseWideViewPort(tv);
        s.setLoadWithOverviewMode(tv);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        // Lets a debug build be inspected from chrome://inspect.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new Client());
        web.requestFocus();

        if (server().isEmpty()) {
            openSetup();
        } else {
            openApp();
        }
    }

    private String server() {
        return prefs.getString(KEY_SERVER, "");
    }

    private void openApp() {
        web.loadUrl(server() + PREFIX + "index.html");
    }

    private void openSetup() {
        web.loadUrl(SETUP_ORIGIN + PREFIX + "setup.html");
    }

    private void js(String script) {
        web.evaluateJavascript(script, null);
    }

    // ---------------------------------------------------------------- WebView

    private static boolean sameOrigin(Uri a, String origin) {
        Uri b = Uri.parse(origin);
        return a.getScheme() != null && a.getScheme().equalsIgnoreCase(b.getScheme())
                && a.getEncodedAuthority() != null
                && a.getEncodedAuthority().equalsIgnoreCase(b.getEncodedAuthority());
    }

    private boolean isOurOrigin(Uri uri) {
        return sameOrigin(uri, SETUP_ORIGIN) || (!server().isEmpty() && sameOrigin(uri, server()));
    }

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String path = uri.getPath();
            if (path == null || !path.startsWith(PREFIX) || !isOurOrigin(uri)) return null;
            String asset = path.substring(PREFIX.length());
            try {
                if (asset.contains("..")) throw new IOException("bad path");
                InputStream in = getAssets().open("app/" + asset);
                return new WebResourceResponse(mime(asset), "UTF-8", in);
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                        null, new ByteArrayInputStream(new byte[0]));
            }
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            // The JS bridge must only ever be visible to our own pages.
            return !isOurOrigin(Uri.parse(url));
        }
    }

    private static String mime(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "application/javascript";
        if (name.endsWith(".css")) return "text/css";
        return "application/octet-stream";
    }

    // ---------------------------------------------------- Back and fullscreen

    /** Back button and back gesture go to the page first; it returns false when at the root. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("!!(window.appBack && window.appBack())", value -> {
            if (!"true".equals(value)) finish();
        });
    }

    // ------------------------------------------------------------- Device type

    private boolean isTelevision() {
        PackageManager pm = getPackageManager();
        UiModeManager ui = (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
        return (ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION)
                || pm.hasSystemFeature("amazon.hardware.fire_tv")
                || pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK);
    }

    /** Samsung DeX, or another desktop-style environment. Can change while the app is running. */
    private boolean isDesktop() {
        if (forcedDevice != null) return "desktop".equals(forcedDevice);
        Configuration config = getResources().getConfiguration();
        if ((config.uiMode & Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_DESK) return true;
        try {
            // Samsung's documented DeX check; these fields only exist on Samsung devices.
            Class<?> c = config.getClass();
            if (c.getField("SEM_DESKTOP_MODE_ENABLED").getInt(c) == c.getField("semDesktopModeEnabled").getInt(config)) {
                return true;
            }
        } catch (Exception notSamsung) {
            // Not a Samsung device.
        }
        return getPackageManager().hasSystemFeature("android.hardware.type.pc");
    }

    private String deviceType() {
        return tv ? "tv" : isDesktop() ? "desktop" : "phone";
    }

    // -------------------------------------------------------------- Fullscreen

    private boolean playerOpen;
    private boolean desktopFullscreen;

    @SuppressWarnings("deprecation")
    private void applySystemBars() {
        boolean hide = tv || (playerOpen && !isDesktop()) || desktopFullscreen;
        getWindow().getDecorView().setSystemUiVisibility(hide
                ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                : View.SYSTEM_UI_FLAG_VISIBLE);
    }

    /** Only a handheld phone is turned to landscape; tablets, TVs and desktop windows stay put. */
    private void setPlayerMode(boolean on) {
        playerOpen = on;
        if (!tv) {
            boolean handheldPhone = !isDesktop() && getResources().getConfiguration().smallestScreenWidthDp < 600;
            setRequestedOrientation(on && handheldPhone ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (!on && desktopFullscreen) setDesktopFullscreen(false);
        else applySystemBars();
    }

    private void setDesktopFullscreen(boolean on) {
        desktopFullscreen = on;
        // Android 14 lets a desktop window ask to cover the screen; older versions only hide the bars.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            try {
                requestFullscreenMode(on ? Activity.FULLSCREEN_MODE_REQUEST_ENTER
                        : Activity.FULLSCREEN_MODE_REQUEST_EXIT, null);
            } catch (RuntimeException unsupported) {
                // The window manager refused; the bars are still hidden below.
            }
        }
        applySystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && (tv || playerOpen || desktopFullscreen)) applySystemBars();
    }

    /** Docking into DeX or back while running: re-decide orientation and system bars. */
    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (playerOpen) setPlayerMode(true);
    }

    // ------------------------------------------------------------ Remote keys

    private static String keyName(int code) {
        switch (code) {
            case KeyEvent.KEYCODE_DPAD_UP: return "up";
            case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
            case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
            case KeyEvent.KEYCODE_BUTTON_A: return "select";
            case KeyEvent.KEYCODE_BACK: return "back";
            case KeyEvent.KEYCODE_MENU: return "menu";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return "playpause";
            case KeyEvent.KEYCODE_MEDIA_PLAY: return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE: return "pause";
            case KeyEvent.KEYCODE_MEDIA_REWIND: return "rewind";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return "forward";
            case KeyEvent.KEYCODE_MEDIA_NEXT: return "next";
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS: return "previous";
            default: return null;
        }
    }

    /** All remote buttons go through one path: tvKey(name, repeatCount) in the page. */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        String name = tv ? keyName(event.getKeyCode()) : null;
        if (name == null) return super.dispatchKeyEvent(event);
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            if (name.equals("back")) {
                if (event.getRepeatCount() == 0) {
                    web.evaluateJavascript("!!(window.appBack && window.appBack())", value -> {
                        if (!"true".equals(value)) finish();
                    });
                }
            } else {
                js("window.tvKey && window.tvKey('" + name + "'," + event.getRepeatCount() + ")");
            }
        }
        return true;
    }

    // ------------------------------------------------------------- Lifecycle

    // On a TV, pause as soon as something covers the app. Elsewhere a window can lose focus while
    // still visible (DeX, split screen), so playback only stops once it is no longer on screen.
    @Override
    protected void onPause() {
        if (tv) suspendPage();
        super.onPause();
    }

    @Override
    protected void onStop() {
        if (!tv) suspendPage();
        super.onStop();
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (!tv) resumePage();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (tv) resumePage();
    }

    private void suspendPage() {
        js("window.appPause && window.appPause()");
        web.onPause();
    }

    private void resumePage() {
        web.onResume();
        js("window.appResume && window.appResume()");
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    // ---------------------------------------------------------------- Bridge

    private class Bridge {
        @JavascriptInterface
        public String getServer() {
            return server();
        }

        @JavascriptInterface
        public void openSetup() {
            runOnUiThread(MainActivity.this::openSetup);
        }

        @JavascriptInterface
        public void openApp() {
            runOnUiThread(() -> {
                if (!server().isEmpty()) MainActivity.this.openApp();
            });
        }

        @JavascriptInterface
        public String getDeviceType() {
            return deviceType();
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(MainActivity.this::finish);
        }

        @JavascriptInterface
        public void toggleFullscreen() {
            runOnUiThread(() -> setDesktopFullscreen(!desktopFullscreen));
        }

        /** TV text entry uses a native dialog, which works reliably with a remote's keyboard. */
        @JavascriptInterface
        public void prompt(String id, String title, String value, String type) {
            runOnUiThread(() -> showPrompt(id, title, value, type));
        }

        @JavascriptInterface
        public void setPlayerMode(boolean on) {
            runOnUiThread(() -> MainActivity.this.setPlayerMode(on));
        }

        /** Saves a finished export from the server into the phone's Downloads. */
        @JavascriptInterface
        public void download(String path, String filename) {
            runOnUiThread(() -> startDownload(path, filename));
        }

        /** Checks that a SyncStream server answers at the address, then saves it and opens the app. */
        @JavascriptInterface
        public void connect(String origin) {
            new Thread(() -> {
                String error = probe(origin);
                runOnUiThread(() -> {
                    if (error == null) {
                        prefs.edit().putString(KEY_SERVER, origin).apply();
                        web.clearHistory();
                        MainActivity.this.openApp();
                    } else {
                        js("window.connectFailed && window.connectFailed(" + JSONObject.quote(error) + ")");
                    }
                });
            }).start();
        }
    }

    private static String probe(String origin) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(origin + "/api/auth/me").openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            int code = c.getResponseCode();
            if (code != 200) return "The server answered with HTTP " + code + ".";
            StringBuilder body = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
                char[] buf = new char[2048];
                int n;
                while ((n = r.read(buf)) > 0 && body.length() < 65536) body.append(buf, 0, n);
            }
            if (!new JSONObject(body.toString()).has("authenticated")) {
                return "That address is not a SyncStream server.";
            }
            return null;
        } catch (org.json.JSONException e) {
            return "That address is not a SyncStream server.";
        } catch (Exception e) {
            return "Could not reach the server. Check the address and that the server is running.";
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void startDownload(String path, String filename) {
        // Only files from the configured server.
        if (server().isEmpty() || !path.startsWith("/api/downloads/file/")) return;
        String name = filename.replaceAll("[^A-Za-z0-9 ._()-]", "_");
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(server() + path))
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        // Public Downloads needs no permission from Android 10; older versions use the app's folder.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
        } else {
            request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
        }
        ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
    }

    private void showPrompt(String id, String title, String value, String type) {
        final EditText input = new EditText(this);
        final String[] result = {null}; // stays null when the dialog is cancelled
        int inputType = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
        if ("password".equals(type)) inputType = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD;
        if ("url".equals(type)) inputType = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI;
        input.setInputType(inputType);
        input.setSingleLine(true);
        input.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        input.setText(value);
        input.setSelection(input.getText().length());

        final AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(title)
                .setView(input)
                .setPositiveButton("OK", (DialogInterface d, int w) -> result[0] = input.getText().toString())
                .setNegativeButton("Cancel", null)
                .create();
        input.setOnEditorActionListener((TextView v, int actionId, KeyEvent ev) -> {
            // The on-screen keyboard reports "Done"; a remote or hardware Enter arrives as a key event.
            boolean enter = ev != null && ev.getKeyCode() == KeyEvent.KEYCODE_ENTER;
            if (actionId != EditorInfo.IME_ACTION_DONE && !enter) return false;
            if (ev == null || ev.getAction() == KeyEvent.ACTION_DOWN) {
                result[0] = input.getText().toString();
                dialog.dismiss();
            }
            return true;
        });
        dialog.setOnShowListener(d -> {
            input.requestFocus();
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) imm.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT);
        });
        dialog.setOnDismissListener(d -> {
            View decor = getWindow().getDecorView();
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(decor.getWindowToken(), 0);
            web.requestFocus();
            js("window.tvTextClosed && window.tvTextClosed(" + JSONObject.quote(id) + ","
                    + (result[0] == null ? "null" : JSONObject.quote(result[0])) + ")");
        });
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        dialog.show();
    }
}
