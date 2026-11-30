package com.bhs.studioview;

import android.view.InputDevice;
import android.view.KeyEvent;

/** Plain-JVM check of the button mapping: tv-app/check/run.sh */
public class KeysCheck {
    static int fail = 0, pass = 0;
    static void eq(String what, Object got, Object want) {
        if (want == null ? got == null : want.equals(got)) pass++;
        else { fail++; System.out.println("FAIL " + what + ": got " + got + ", want " + want); }
    }
    public static void main(String[] a) {
        // DualShock 4 on Android 10, and the TV remote
        eq("cross", Keys.action(KeyEvent.KEYCODE_BUTTON_A), "select");
        eq("circle", Keys.action(KeyEvent.KEYCODE_BUTTON_B), "back");
        eq("square", Keys.action(KeyEvent.KEYCODE_BUTTON_X), "square");
        eq("triangle", Keys.action(KeyEvent.KEYCODE_BUTTON_Y), "triangle");
        eq("L1", Keys.action(KeyEvent.KEYCODE_BUTTON_L1), "l1");
        eq("R1", Keys.action(KeyEvent.KEYCODE_BUTTON_R1), "r1");
        eq("L2", Keys.action(KeyEvent.KEYCODE_BUTTON_L2), "l2");
        eq("R2", Keys.action(KeyEvent.KEYCODE_BUTTON_R2), "r2");
        eq("share", Keys.action(KeyEvent.KEYCODE_BUTTON_SELECT), "share");
        eq("options", Keys.action(KeyEvent.KEYCODE_BUTTON_START), "options");
        eq("PS left to Android", Keys.action(KeyEvent.KEYCODE_BUTTON_MODE), null);
        eq("home left to Android", Keys.action(KeyEvent.KEYCODE_HOME), null);
        eq("volume left to Android", Keys.action(KeyEvent.KEYCODE_VOLUME_UP), null);
        eq("remote OK", Keys.action(KeyEvent.KEYCODE_DPAD_CENTER), "select");
        eq("remote back", Keys.action(KeyEvent.KEYCODE_BACK), "back");
        eq("remote up", Keys.action(KeyEvent.KEYCODE_DPAD_UP), "up");
        eq("remote right", Keys.action(KeyEvent.KEYCODE_DPAD_RIGHT), "right");
        eq("play/pause", Keys.action(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE), "playpause");
        eq("letters go to the page", Keys.action(KeyEvent.KEYCODE_P), null);
        eq("arrows repeat", Keys.repeats("left"), true);
        eq("L2 repeats", Keys.repeats("l2"), true);
        eq("cross does not repeat", Keys.repeats("select"), false);
        eq("hold back for menu", Keys.holdForMenu(KeyEvent.KEYCODE_BACK), true);
        eq("hold circle for menu", Keys.holdForMenu(KeyEvent.KEYCODE_BUTTON_B), true);
        eq("hold cross: no menu", Keys.holdForMenu(KeyEvent.KEYCODE_BUTTON_A), false);
        eq("gamepad source", Keys.isPad(InputDevice.SOURCE_GAMEPAD | InputDevice.SOURCE_KEYBOARD), true);
        eq("joystick source", Keys.isPad(InputDevice.SOURCE_JOYSTICK), true);
        eq("remote is not a pad", Keys.isPad(InputDevice.SOURCE_DPAD | InputDevice.SOURCE_KEYBOARD), false);
        eq("stick centre", Keys.directions(0.1f, -0.2f, 0, 0).toString(), "[]");
        eq("stick left", Keys.directions(-0.9f, 0, 0, 0).toString(), "[left]");
        eq("stick up-right", Keys.directions(0.8f, -0.7f, 0, 0).toString(), "[right, up]");
        eq("hat down", Keys.directions(0, 0, 0, 1f).toString(), "[down]");
        eq("hat left", Keys.directions(0, 0, -1f, 0).toString(), "[left]");
        System.out.println(pass + " passed, " + fail + " failed");
        System.exit(fail == 0 ? 0 : 1);
    }
}
