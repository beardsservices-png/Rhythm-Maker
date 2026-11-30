package com.bhs.studioview;

import android.view.InputDevice;
import android.view.KeyEvent;

import java.util.LinkedHashSet;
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
}
