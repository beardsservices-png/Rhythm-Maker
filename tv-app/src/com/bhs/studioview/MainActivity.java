package com.bhs.studioview;

import android.app.Activity;
import android.Manifest;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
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
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;

import java.util.ArrayList;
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
 *  - the controller goes straight to the page: v2 (this) hands over every button down and up,
 *    both sticks and the triggers (TvInput.key / TvInput.axes), so the page can tell a tap from a
 *    hold, read the right stick and L3 / R3; a page without those still gets v1 presses;
 *  - the microphone, for "hold RT to record" (Android asks once);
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
    /** What the page takes: 2 = buttons down/up + sticks (TvInput.key), 1 = presses only. */
    private int pageApi;
    private final Set<String> held = new HashSet<>();
    private final Map<Integer, int[]> axisLayout = new HashMap<>();
    private final boolean[] hatWas = new boolean[4];
    private float[] axesSent = new float[6];
    private PermissionRequest micAsk;
    private static final int MIC_REQUEST = 7;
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
        web.setWebChromeClient(new Chrome());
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

    /** v2: a button went down or up. */
    private void key(String name, boolean down) {
        if (down) held.add(name); else held.remove(name);
        web.evaluateJavascript("window.TvInput&&TvInput.key&&TvInput.key('" + name + "'," + down + ")", null);
    }

    private void raw(int code, String info) {
        web.evaluateJavascript("window.TvInput&&TvInput.raw&&TvInput.raw(" + code + ",'" + info.replace("'", "") + "')", null);
    }

    /** Everything let go (the app lost focus, the page reloaded): nothing stays "held" on the page. */
    private void releaseAll() {
        if (pageApi < 2) { held.clear(); return; }
        for (String n : new ArrayList<>(held)) key(n, false);
        if (Keys.changed(axesSent, new float[6])) sendAxes(new float[6]);
        java.util.Arrays.fill(hatWas, false);
    }

    private void sendAxes(float[] v) {
        axesSent = v;
        web.evaluateJavascript("window.TvInput&&TvInput.axes&&TvInput.axes(" + v[0] + "," + v[1] + "," + v[2] + ","
                + v[3] + "," + v[4] + "," + v[5] + ")", null);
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
                if (tvReady && pageApi >= 2) { String n = Keys.button(code); key(n, true); key(n, false); }
                else back();
            }
            return true;
        }

        if (tvReady && !offline && pageApi >= 2) {
            String name = Keys.button(code);
            if (name != null) {
                if (down && e.getRepeatCount() == 0) key(name, true);
                else if (up) key(name, false);
                return true;   // the page repeats arrows itself
            }
            if (Keys.unknownPadButton(code, e.getSource())) {
                if (down && e.getRepeatCount() == 0) raw(code, KeyEvent.keyCodeToString(code));
                return true;
            }
            return super.dispatchKeyEvent(e);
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
        if (pageApi >= 2) {
            int[] lay = layoutFor(e.getDeviceId());
            float[] v = {
                e.getAxisValue(MotionEvent.AXIS_X), e.getAxisValue(MotionEvent.AXIS_Y),
                lay[0] < 0 ? 0 : e.getAxisValue(lay[0]), lay[1] < 0 ? 0 : e.getAxisValue(lay[1]),
                lay[2] < 0 ? 0 : e.getAxisValue(lay[2]), lay[3] < 0 ? 0 : e.getAxisValue(lay[3])
            };
            if (Keys.changed(axesSent, v)) sendAxes(v);
            boolean[] hat = Keys.hat(e.getAxisValue(MotionEvent.AXIS_HAT_X), e.getAxisValue(MotionEvent.AXIS_HAT_Y));
            String[] names = { "left", "right", "up", "down" };
            for (int i = 0; i < 4; i++) if (hat[i] != hatWas[i]) { hatWas[i] = hat[i]; key(names[i], hat[i]); }
            return true;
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

    /** Which axes are this controller's right stick and triggers (worked out once, told to the page's guide). */
    private int[] layoutFor(int id) {
        int[] lay = axisLayout.get(id);
        if (lay != null) return lay;
        Map<Integer, Float> mins = new HashMap<>();
        InputDevice dev = InputDevice.getDevice(id);
        if (dev != null) for (InputDevice.MotionRange r : dev.getMotionRanges()) {
            if ((r.getSource() & InputDevice.SOURCE_CLASS_JOYSTICK) != 0) mins.put(r.getAxis(), r.getMin());
        }
        lay = Keys.layout(mins);
        axisLayout.put(id, lay);
        raw(-1, "controller axes: right stick " + Keys.axisName(lay[0]) + "/" + Keys.axisName(lay[1])
                + ", LT " + Keys.axisName(lay[2]) + ", RT " + Keys.axisName(lay[3]));
        return lay;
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

    @Override public void onInputDeviceChanged(int id) { axisLayout.remove(id); }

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
        releaseAll();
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

    /** The page asks for the microphone (hold RT to record): only the Studio's own address gets it. */
    final class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(final PermissionRequest req) {
            ui.post(new Runnable() { @Override public void run() { answerMic(req); } });
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest req) { if (micAsk == req) micAsk = null; }
    }

    private void answerMic(PermissionRequest req) {
        boolean wantsMic = false;
        for (String r : req.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsMic = true;
        String ours = Uri.parse(url()).getHost();
        if (!wantsMic || ours == null || !ours.equalsIgnoreCase(req.getOrigin().getHost())) { req.deny(); return; }
        if (Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            req.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            return;
        }
        if (micAsk != null) micAsk.deny();
        micAsk = req;
        requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC_REQUEST);
    }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code != MIC_REQUEST || micAsk == null) return;
        PermissionRequest req = micAsk; micAsk = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            req.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
        } else req.deny();
    }

    final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, String u) { return false; }

        @Override public void onPageStarted(WebView v, String u, Bitmap icon) { tvReady = false; pageApi = 0; held.clear(); }

        @Override public void onPageFinished(WebView v, String u) {
            CookieManager.getInstance().flush();
            if (offline) return;
            v.evaluateJavascript("window.TvInput?(TvInput.key&&TvInput.axes?2:TvInput.press?1:0):0", new ValueCallback<String>() {
                @Override public void onReceiveValue(String r) {
                    try { pageApi = Integer.parseInt(String.valueOf(r).trim()); } catch (Exception ex) { pageApi = 0; }
                    tvReady = pageApi > 0;
                    axesSent = new float[6];
                }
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
