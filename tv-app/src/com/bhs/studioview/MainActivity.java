package com.bhs.studioview;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.hardware.input.InputManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * BHS StudioView for Android TV: the TV screen of the Rhythm Shop Studio, full screen.
 *
 * It is a window onto the live site (tv.html), so every StudioView change on the site
 * reaches the TV with no new app. The Studio itself still runs on the PC, which makes the
 * sound. What this app adds over the TV's browser:
 *  - it opens the TV page directly (HiBrowser drops the path of any address it is given);
 *  - the controller's buttons go straight to the page as StudioView actions, so ✕ ○ □ △,
 *    L1 R1 L2 R2, Share and Options all work, whether or not the WebView passes the
 *    controller to the page itself;
 *  - Back never closes it by accident (hold Back or ○ for the app menu);
 *  - the screen stays on, and a lost connection retries by itself.
 */
public class MainActivity extends Activity implements InputManager.InputDeviceListener {
    static final String DEFAULT_URL = "https://rhythm-maker-production.up.railway.app/tv.html";
    private static final long MENU_HOLD_MS = 1200;
    private static final long REPEAT_START_MS = 380;
    private static final long REPEAT_EVERY_MS = 90;
    private static final long RETRY_MS = 6000;
    private static final int BG = 0xFF191A17;   // base.css --bg, so no white flash

    private WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private InputManager inputs;
    private String versionName = "?";

    /** The TV page's controls are loaded: buttons go to it as actions. */
    private boolean tvReady;
    private boolean offline;
    private boolean menuShownThisPress;
    private long lastRepeatAt;
    private final Set<String> stickHeld = new HashSet<>();
    private final Map<String, Integer> stickPress = new HashMap<>();
    private final Set<Integer> pads = new HashSet<>();

    private final Runnable retry = new Runnable() {
        @Override public void run() { if (offline) load(); }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        try { versionName = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception ignored) { }
        rememberUrlFrom(getIntent());

        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " BHSStudioView/" + versionName);
        CookieManager.getInstance().setAcceptCookie(true);
        web.addJavascriptInterface(new Bridge(), "StudioViewApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);

        inputs = (InputManager) getSystemService(INPUT_SERVICE);
        for (int id : InputDevice.getDeviceIds()) notePad(id);
        load();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (rememberUrlFrom(intent)) load();
    }

    /** `adb shell am start -n com.bhs.studioview/.MainActivity --es url <address>` sets the address. */
    private boolean rememberUrlFrom(Intent intent) {
        String u = intent == null ? null : intent.getStringExtra("url");
        if (u == null || u.trim().isEmpty()) return false;
        prefs().edit().putString("url", u.trim()).apply();
        return true;
    }

    private SharedPreferences prefs() { return getSharedPreferences("studioview", MODE_PRIVATE); }

    private String url() { return prefs().getString("url", DEFAULT_URL); }

    private void load() {
        ui.removeCallbacks(retry);
        offline = false;
        tvReady = false;
        web.loadUrl(url());
    }

    private void showOffline(String why) {
        if (offline) return;
        offline = true;
        tvReady = false;
        String html = "<!doctype html><meta name=viewport content='width=device-width'>"
                + "<body style='margin:0;background:#191a17;color:#e9e1cc;font:28px Georgia,serif;"
                + "display:flex;align-items:center;justify-content:center;height:100vh;text-align:center'>"
                + "<div><div style='color:#d99a3a;font-size:44px;margin-bottom:24px'>StudioView can't reach the Studio</div>"
                + "<div>" + esc(why) + "</div>"
                + "<div style='color:#75705f;margin-top:32px;font-size:24px'>Trying again every few seconds.<br>"
                + "OK or ✕ tries now · hold Back for the menu<br>" + esc(url()) + "</div></div>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
        ui.removeCallbacks(retry);
        ui.postDelayed(retry, RETRY_MS);
    }

    private static String esc(String s) {
        return String.valueOf(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    /** Hand an action to the page, exactly as if tv-input.js had read it itself. */
    private void press(String action, boolean repeat) {
        web.evaluateJavascript("window.TvInput&&TvInput.press&&TvInput.press('" + action + "'," + repeat + ")", null);
    }

    private void back() {
        if (tvReady) press("back", false);
        else if (!offline && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    // ── keys: TV remote and controller buttons ──
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int code = e.getKeyCode();
        boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
        boolean up = e.getAction() == KeyEvent.ACTION_UP;

        if (code == KeyEvent.KEYCODE_MENU) { if (up) showMenu(); return true; }

        if (Keys.holdForMenu(code)) {
            if (down) {
                if (e.getRepeatCount() == 0) menuShownThisPress = false;
                else if (!menuShownThisPress && e.getEventTime() - e.getDownTime() >= MENU_HOLD_MS) {
                    menuShownThisPress = true;
                    showMenu();
                }
            } else if (up && !menuShownThisPress && !e.isCanceled()) {
                back();
            }
            return true;
        }

        String action = Keys.action(code);
        if (offline) {
            if (up && "select".equals(action)) load();
            return action != null || super.dispatchKeyEvent(e);
        }
        // The sign-in page (and anything that isn't the TV page) keeps normal browser keys.
        if (!tvReady || action == null) return super.dispatchKeyEvent(e);

        if (down) {
            if (e.getRepeatCount() == 0) press(action, false);
            else if (Keys.repeats(action) && e.getEventTime() - lastRepeatAt >= REPEAT_EVERY_MS) {
                lastRepeatAt = e.getEventTime();
                press(action, true);
            }
        }
        return true;
    }

    // ── left stick and the D-pad hat ──
    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent e) {
        if (!tvReady || offline || !Keys.isPad(e.getSource()) || e.getAction() != MotionEvent.ACTION_MOVE) {
            return super.dispatchGenericMotionEvent(e);
        }
        Set<String> now = Keys.directions(e.getAxisValue(MotionEvent.AXIS_X), e.getAxisValue(MotionEvent.AXIS_Y),
                e.getAxisValue(MotionEvent.AXIS_HAT_X), e.getAxisValue(MotionEvent.AXIS_HAT_Y));
        stickHeld.retainAll(now);
        for (String d : now) {
            if (stickHeld.add(d)) {
                press(d, false);
                repeatWhileHeld(d);
            }
        }
        return true;
    }

    private void repeatWhileHeld(final String d) {
        final int n = (stickPress.containsKey(d) ? stickPress.get(d) : 0) + 1;
        stickPress.put(d, n);
        ui.postDelayed(new Runnable() {
            @Override public void run() {
                if (!stickHeld.contains(d) || stickPress.get(d) != n || !tvReady) return;
                press(d, true);
                ui.postDelayed(this, REPEAT_EVERY_MS);
            }
        }, REPEAT_START_MS);
    }

    // ── controller plugged in / switched off ──
    private boolean notePad(int id) {
        InputDevice dev = InputDevice.getDevice(id);
        if (dev == null || dev.isVirtual() || !Keys.isPad(dev.getSources())) return false;
        pads.add(id);
        return true;
    }

    @Override public void onInputDeviceAdded(int id) {
        if (notePad(id) && tvReady) press("pad-connected", false);
    }

    @Override public void onInputDeviceRemoved(int id) {
        if (pads.remove(id) && tvReady) press("pad-disconnected", false);
    }

    @Override public void onInputDeviceChanged(int id) { }

    // ── the app's own menu (hold Back / ○, or the remote's menu key) ──
    private void showMenu() {
        String[] items = { "Reload", "Change the Studio address…", "Close StudioView" };
        new AlertDialog.Builder(this)
                .setTitle("StudioView " + versionName)
                .setItems(items, new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) {
                        if (which == 0) load();
                        else if (which == 1) askAddress();
                        else finish();
                    }
                })
                .show();
    }

    private void askAddress() {
        final EditText box = new EditText(this);
        box.setSingleLine();
        box.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        box.setText(url());
        new AlertDialog.Builder(this)
                .setTitle("Studio address")
                .setMessage("Normally " + DEFAULT_URL)
                .setView(box)
                .setPositiveButton("Open", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface d, int w) {
                        String u = box.getText().toString().trim();
                        if (u.isEmpty()) u = DEFAULT_URL;
                        if (!u.matches("(?i)^https?://.*")) u = "https://" + u;
                        prefs().edit().putString("url", u).apply();
                        load();
                    }
                })
                .setNeutralButton("Normal address", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface d, int w) {
                        prefs().edit().remove("url").apply();
                        load();
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    // ── lifecycle ──
    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        inputs.registerInputDeviceListener(this, ui);
    }

    @Override protected void onPause() {
        inputs.unregisterInputDeviceListener(this);
        stickHeld.clear();
        web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        web.destroy();
        super.onDestroy();
    }

    /** window.StudioViewApp in the page: tells tv-input.js it is inside the app. */
    final class Bridge {
        @JavascriptInterface public String version() { return versionName; }
    }

    final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, String u) { return false; }

        @Override public void onPageStarted(WebView v, String u, Bitmap icon) { tvReady = false; }

        @Override public void onPageFinished(WebView v, String u) {
            CookieManager.getInstance().flush();
            if (offline) return;
            v.evaluateJavascript("!!(window.TvInput&&TvInput.press)", new ValueCallback<String>() {
                @Override public void onReceiveValue(String r) { tvReady = "true".equals(r); }
            });
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame()) showOffline(String.valueOf(err.getDescription()));
        }

        @SuppressWarnings("deprecation")
        @Override public void onReceivedError(WebView v, int code, String desc, String failingUrl) {
            if (Build.VERSION.SDK_INT < 23) showOffline(desc);
        }

        @Override public void onReceivedHttpError(WebView v, WebResourceRequest req, WebResourceResponse resp) {
            if (req.isForMainFrame() && resp.getStatusCode() >= 500) {
                showOffline("The Studio answered " + resp.getStatusCode() + " (it may be restarting).");
            }
        }
    }
}
