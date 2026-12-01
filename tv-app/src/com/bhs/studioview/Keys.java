package com.bhs.studioview;

import android.view.InputDevice;
import android.view.KeyEvent;

import android.view.MotionEvent;

import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Android input -> StudioView actions (the names tv-input.js uses). Pure: only Android
 * constants, which are compiled in, so this class runs on a plain JVM for the check in
 * tv-app/check/KeysCheck.java.
 *
 * Android 10's DualShock 4 layout: Cross = BUTTON_A, Circle = BUTTON_B, Square = BUTTON_X,
 * Triangle = BUTTON_Y, Share = BUTTON_SELECT, Options = BUTTON_START, PS = BUTTON_MODE
 * (left to Android). The D-pad arrives either as DPAD keys or as the hat axes; the left
 * stick as AXIS_X / AXIS_Y.
 */
final class Keys {
    private Keys() {}

    static final float STICK = 0.6f;   // same threshold as the page's own Gamepad API code
    static final float HAT = 0.5f;

    /** The action for a key, or null to let the page (or Android) handle it as usual. */
    static String action(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP: return "up";
            case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
            case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
            case KeyEvent.KEYCODE_BUTTON_A: return "select";
            case KeyEvent.KEYCODE_BACK:
            case KeyEvent.KEYCODE_BUTTON_B:
            case KeyEvent.KEYCODE_ESCAPE: return "back";
            case KeyEvent.KEYCODE_BUTTON_X: return "square";
            case KeyEvent.KEYCODE_BUTTON_Y: return "triangle";
            case KeyEvent.KEYCODE_BUTTON_L1: return "l1";
            case KeyEvent.KEYCODE_BUTTON_R1: return "r1";
            case KeyEvent.KEYCODE_BUTTON_L2: return "l2";
            case KeyEvent.KEYCODE_BUTTON_R2: return "r2";
            case KeyEvent.KEYCODE_BUTTON_SELECT: return "share";
            case KeyEvent.KEYCODE_BUTTON_START: return "options";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_STOP: return "playpause";
            default: return null;
        }
    }

    /** Held arrows and L2 / R2 repeat on purpose (scrolling, adjusting); other buttons don't. */
    static boolean repeats(String action) {
        return "up".equals(action) || "down".equals(action) || "left".equals(action)
                || "right".equals(action) || "l2".equals(action) || "r2".equals(action);
    }

    /** Back and Circle: a tap is "back"; holding opens the app's own menu. */
    static boolean holdForMenu(int keyCode) {
        return keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_BUTTON_B;
    }

    static boolean isPad(int source) {
        return (source & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                || (source & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
    }

    /** Directions the left stick and the D-pad hat are pushing right now. */
    static Set<String> directions(float x, float y, float hatX, float hatY) {
        Set<String> d = new LinkedHashSet<>();
        if (x < -STICK || hatX < -HAT) d.add("left");
        if (x > STICK || hatX > HAT) d.add("right");
        if (y < -STICK || hatY < -HAT) d.add("up");
        if (y > STICK || hatY > HAT) d.add("down");
        return d;
    }

    // ── v2: buttons by name, down and up, for TvInput.key(name, down) ──

    /**
     * The button name the page's controller model uses, or null. Unlike action(), this keeps
     * every button apart (the page decides tap / hold / repeat itself): L3 / R3 are the stick
     * clicks, ok / back are the TV remote's, a / b the controller's.
     */
    static String button(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP: return "up";
            case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
            case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER: return "ok";
            case KeyEvent.KEYCODE_BACK:
            case KeyEvent.KEYCODE_ESCAPE: return "back";
            case KeyEvent.KEYCODE_BUTTON_A: return "a";
            case KeyEvent.KEYCODE_BUTTON_B: return "b";
            case KeyEvent.KEYCODE_BUTTON_X: return "x";
            case KeyEvent.KEYCODE_BUTTON_Y: return "y";
            case KeyEvent.KEYCODE_BUTTON_L1: return "l1";
            case KeyEvent.KEYCODE_BUTTON_R1: return "r1";
            case KeyEvent.KEYCODE_BUTTON_L2: return "l2";
            case KeyEvent.KEYCODE_BUTTON_R2: return "r2";
            case KeyEvent.KEYCODE_BUTTON_THUMBL: return "l3";
            case KeyEvent.KEYCODE_BUTTON_THUMBR: return "r3";
            case KeyEvent.KEYCODE_BUTTON_START: return "start";
            case KeyEvent.KEYCODE_BUTTON_SELECT: return "select";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_STOP: return "playpause";
            default: return null;
        }
    }

    /** A controller button with no name above (BUTTON_C, Z, 1..16…): reported to the page so the
     *  controller guide can show it. The PS / Home button stays Android's. */
    static boolean unknownPadButton(int keyCode, int source) {
        return isPad(source) && button(keyCode) == null && keyCode != KeyEvent.KEYCODE_BUTTON_MODE
                && keyCode != KeyEvent.KEYCODE_HOME && gamepadButton(keyCode);
    }

    /** KeyEvent.isGamepadButton, written out so the plain-JVM check can run it. */
    static boolean gamepadButton(int k) {
        return (k >= KeyEvent.KEYCODE_BUTTON_A && k <= KeyEvent.KEYCODE_BUTTON_MODE)
                || (k >= KeyEvent.KEYCODE_BUTTON_1 && k <= KeyEvent.KEYCODE_BUTTON_16);
    }

    /** The D-pad hat as buttons: [left, right, up, down] pressed. */
    static boolean[] hat(float hatX, float hatY) {
        return new boolean[] { hatX < -HAT, hatX > HAT, hatY < -HAT, hatY > HAT };
    }

    /**
     * Right stick and triggers. Android 10's DualShock 4 layout puts the right stick on Z / RZ and
     * the triggers on LTRIGGER / RTRIGGER; other pads use RX / RY and BRAKE / GAS. The largest wins.
     */
    static float pick(float a, float b) { return Math.abs(a) >= Math.abs(b) ? a : b; }

    /** Small changes are not worth a round trip to the page. */
    static boolean changed(float[] was, float[] now) {
        for (int i = 0; i < now.length; i++) {
            if (Math.abs(was[i] - now[i]) > 0.04f) return true;
            if ((Math.abs(was[i]) < 0.02f) != (Math.abs(now[i]) < 0.02f)) return true;
        }
        return false;
    }

    /**
     * Which axes are the right stick and the triggers on THIS controller: {rightX, rightY, LT, RT},
     * -1 where it has none. Drivers differ (hid-sony vs plain HID: the DualShock's right stick may be
     * Z / RZ or RX / RY, its triggers LTRIGGER / RTRIGGER, RX / RY or Z / RZ), so pick by what the
     * controller says about each axis: a stick goes below zero, a trigger doesn't.
     * @param mins axis -> the lowest value that axis reports (only the axes the controller has)
     */
    static int[] layout(Map<Integer, Float> mins) {
        int rx = first(mins, true, MotionEvent.AXIS_Z, MotionEvent.AXIS_RX);
        int ry = first(mins, true, MotionEvent.AXIS_RZ, MotionEvent.AXIS_RY);
        int lt = first(mins, false, MotionEvent.AXIS_LTRIGGER, MotionEvent.AXIS_BRAKE, MotionEvent.AXIS_RX, MotionEvent.AXIS_Z);
        int rt = first(mins, false, MotionEvent.AXIS_RTRIGGER, MotionEvent.AXIS_GAS, MotionEvent.AXIS_RY, MotionEvent.AXIS_RZ);
        if (lt == rx) lt = -1; if (rt == ry) rt = -1;
        return new int[] { rx, ry, lt, rt };
    }

    private static int first(Map<Integer, Float> mins, boolean stick, int... axes) {
        for (int a : axes) {
            Float m = mins.get(a);
            if (m == null) continue;
            if (stick ? m < -0.5f : m > -0.1f) return a;
        }
        return -1;
    }

    static String axisName(int a) { return a < 0 ? "none" : MotionEvent.axisToString(a); }
}
