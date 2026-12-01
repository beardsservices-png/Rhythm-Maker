package com.bhs.studioview;

import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;

import java.util.HashMap;
import java.util.Map;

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
        // v2: every button by name, down and up
        eq("v2 cross", Keys.button(KeyEvent.KEYCODE_BUTTON_A), "a");
        eq("v2 square", Keys.button(KeyEvent.KEYCODE_BUTTON_X), "x");
        eq("v2 L2", Keys.button(KeyEvent.KEYCODE_BUTTON_L2), "l2");
        eq("v2 L3", Keys.button(KeyEvent.KEYCODE_BUTTON_THUMBL), "l3");
        eq("v2 R3", Keys.button(KeyEvent.KEYCODE_BUTTON_THUMBR), "r3");
        eq("v2 options", Keys.button(KeyEvent.KEYCODE_BUTTON_START), "start");
        eq("v2 share", Keys.button(KeyEvent.KEYCODE_BUTTON_SELECT), "select");
        eq("v2 remote OK", Keys.button(KeyEvent.KEYCODE_DPAD_CENTER), "ok");
        eq("v2 remote back", Keys.button(KeyEvent.KEYCODE_BACK), "back");
        eq("v2 PS left to Android", Keys.button(KeyEvent.KEYCODE_BUTTON_MODE), null);
        eq("unknown pad button reported", Keys.unknownPadButton(KeyEvent.KEYCODE_BUTTON_C, InputDevice.SOURCE_GAMEPAD), true);
        eq("pad button 5 reported", Keys.unknownPadButton(KeyEvent.KEYCODE_BUTTON_5, InputDevice.SOURCE_GAMEPAD), true);
        eq("PS not reported", Keys.unknownPadButton(KeyEvent.KEYCODE_BUTTON_MODE, InputDevice.SOURCE_GAMEPAD), false);
        eq("known button not reported", Keys.unknownPadButton(KeyEvent.KEYCODE_BUTTON_A, InputDevice.SOURCE_GAMEPAD), false);
        eq("remote key not reported", Keys.unknownPadButton(KeyEvent.KEYCODE_BUTTON_C, InputDevice.SOURCE_DPAD), false);
        eq("hat left", java.util.Arrays.toString(Keys.hat(-1f, 0)), "[true, false, false, false]");
        eq("hat centre", java.util.Arrays.toString(Keys.hat(0, 0)), "[false, false, false, false]");
        eq("tiny stick wobble not sent", Keys.changed(new float[] { 0.30f, 0, 0, 0, 0, 0 }, new float[] { 0.32f, 0, 0, 0, 0, 0 }), false);
        eq("real move sent", Keys.changed(new float[] { 0.30f, 0, 0, 0, 0, 0 }, new float[] { 0.40f, 0, 0, 0, 0, 0 }), true);
        eq("back to centre sent", Keys.changed(new float[] { 0.03f, 0, 0, 0, 0, 0 }, new float[] { 0f, 0, 0, 0, 0, 0 }), true);
        // the right stick and triggers, by driver
        Map<Integer, Float> ds4 = new HashMap<>();   // Android 10's DualShock 4 layout
        ds4.put(MotionEvent.AXIS_X, -1f); ds4.put(MotionEvent.AXIS_Y, -1f); ds4.put(MotionEvent.AXIS_Z, -1f); ds4.put(MotionEvent.AXIS_RZ, -1f);
        ds4.put(MotionEvent.AXIS_LTRIGGER, 0f); ds4.put(MotionEvent.AXIS_RTRIGGER, 0f);
        eq("DS4: right stick Z/RZ, triggers LTRIGGER/RTRIGGER", java.util.Arrays.toString(Keys.layout(ds4)),
                java.util.Arrays.toString(new int[] { MotionEvent.AXIS_Z, MotionEvent.AXIS_RZ, MotionEvent.AXIS_LTRIGGER, MotionEvent.AXIS_RTRIGGER }));
        Map<Integer, Float> sony = new HashMap<>();   // hid-sony without a layout file: right stick RX/RY, triggers Z/RZ
        sony.put(MotionEvent.AXIS_X, -1f); sony.put(MotionEvent.AXIS_Y, -1f); sony.put(MotionEvent.AXIS_RX, -1f); sony.put(MotionEvent.AXIS_RY, -1f);
        sony.put(MotionEvent.AXIS_Z, 0f); sony.put(MotionEvent.AXIS_RZ, 0f);
        eq("hid-sony: right stick RX/RY, triggers Z/RZ", java.util.Arrays.toString(Keys.layout(sony)),
                java.util.Arrays.toString(new int[] { MotionEvent.AXIS_RX, MotionEvent.AXIS_RY, MotionEvent.AXIS_Z, MotionEvent.AXIS_RZ }));
        Map<Integer, Float> remote = new HashMap<>();
        eq("a remote has none", java.util.Arrays.toString(Keys.layout(remote)), "[-1, -1, -1, -1]");
        System.out.println(pass + " passed, " + fail + " failed");
        System.exit(fail == 0 ? 0 : 1);
    }
}
