using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

internal static class WindowsInput {
  private sealed class Settings {
    public int Recording;
    public int Code;
    public int Modifiers;
    public bool Scroll;
    public bool Mouse;
    public IntPtr Window;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct Point {
    public int X;
    public int Y;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct Rect {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct MonitorInfo {
    public int Size;
    public Rect Bounds;
    public Rect WorkArea;
    public uint Flags;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct Message {
    public IntPtr Window;
    public uint Type;
    public UIntPtr WParam;
    public IntPtr LParam;
    public uint Time;
    public Point Point;
    public uint Private;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct KeyboardEvent {
    public uint VkCode;
    public uint ScanCode;
    public uint Flags;
    public uint Time;
    public UIntPtr ExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct MouseEvent {
    public Point Point;
    public uint Data;
    public uint Flags;
    public uint Time;
    public UIntPtr ExtraInfo;
  }

  private delegate IntPtr HookProc(int code, UIntPtr wParam, IntPtr lParam);
  private delegate void TimerProc(IntPtr unusedWindow, uint message, UIntPtr timer, uint tick);

  private const int KeyboardHook = 13;
  private const int MouseHook = 14;
  private const uint KeyDown = 0x0100;
  private const uint KeyUp = 0x0101;
  private const uint SystemKeyDown = 0x0104;
  private const uint SystemKeyUp = 0x0105;
  private const uint Quit = 0x0012;
  private const uint MouseLeftDown = 0x0201;
  private const uint MouseLeftUp = 0x0202;
  private const uint MouseRightDown = 0x0204;
  private const uint MouseRightUp = 0x0205;
  private const uint MouseMiddleDown = 0x0207;
  private const uint MouseMiddleUp = 0x0208;
  private const uint MouseWheel = 0x020A;
  private const uint MouseXDown = 0x020B;
  private const uint MouseXUp = 0x020C;
  private const uint RootAncestor = 2;
  private const uint NearestMonitor = 2;
  private const uint PreviousWindow = 3;
  private const uint NoSize = 0x0001;
  private const uint NoMove = 0x0002;
  private const uint NoActivate = 0x0010;
  private const uint NoOwnerOrder = 0x0200;
  private const uint AsyncPosition = 0x4000;

  private static volatile Settings settings = new Settings();
  private static readonly BlockingCollection<string> output = new BlockingCollection<string>(256);
  private static HookProc keyboard;
  private static HookProc mouse;
  private static TimerProc raiseOverlay;
  private static readonly bool[] heldKeys = new bool[256];
  private static uint threadId;
  private static int recordingId;
  private static int completedRecording;
  private static int pendingMouse = -1;
  private static int mouseModifiers;
  private static int pendingModifier;
  private static int modifierMask;

  [DllImport("kernel32.dll")]
  private static extern uint GetCurrentThreadId();

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr GetModuleHandle(string name);

  [DllImport("user32.dll")]
  private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

  [DllImport("user32.dll", SetLastError = true)]
  private static extern IntPtr SetWindowsHookEx(int id, HookProc callback, IntPtr module, uint thread);

  [DllImport("user32.dll")]
  private static extern bool UnhookWindowsHookEx(IntPtr hook);

  [DllImport("user32.dll")]
  private static extern IntPtr CallNextHookEx(IntPtr hook, int code, UIntPtr parameter, IntPtr data);

  [DllImport("user32.dll")]
  private static extern short GetAsyncKeyState(int key);

  [DllImport("user32.dll")]
  private static extern bool PeekMessage(out Message message, IntPtr window, uint min, uint max, uint remove);

  [DllImport("user32.dll")]
  private static extern int GetMessage(out Message message, IntPtr window, uint min, uint max);

  [DllImport("user32.dll")]
  private static extern IntPtr DispatchMessage(ref Message message);

  [DllImport("user32.dll")]
  private static extern bool PostThreadMessage(uint thread, uint message, UIntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern UIntPtr SetTimer(IntPtr window, UIntPtr id, uint delay, TimerProc callback);

  [DllImport("user32.dll")]
  private static extern bool KillTimer(IntPtr window, UIntPtr id);

  [DllImport("user32.dll")]
  private static extern IntPtr WindowFromPoint(Point point);

  [DllImport("user32.dll")]
  private static extern IntPtr GetAncestor(IntPtr window, uint flags);

  [DllImport("user32.dll")]
  private static extern IntPtr GetWindow(IntPtr window, uint command);

  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr window);

  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);

  [DllImport("user32.dll")]
  private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);

  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr window, out Rect rect);

  [DllImport("user32.dll")]
  private static extern bool SetWindowPos(IntPtr window, IntPtr insertAfter, int x, int y, int width, int height, uint flags);

  private static void Emit(string line) {
    try { output.TryAdd(line); } catch {}
  }

  private static bool IsDown(int key) {
    return (GetAsyncKeyState(key) & 0x8000) != 0;
  }

  private static int Modifiers() {
    int mask = 0;
    if (IsDown(0x10) || IsDown(0xA0) || IsDown(0xA1)) mask |= 1; // Shift
    if (IsDown(0x11) || IsDown(0xA2) || IsDown(0xA3)) mask |= 2; // Ctrl
    if (IsDown(0x12) || IsDown(0xA4) || IsDown(0xA5)) mask |= 4; // Alt
    if (IsDown(0x5B) || IsDown(0x5C)) mask |= 8;                 // Win
    return mask;
  }

  private static int ModifierBit(int key) {
    switch (key) {
      case 0x10: case 0xA0: case 0xA1: return 1;
      case 0x11: case 0xA2: case 0xA3: return 2;
      case 0x12: case 0xA4: case 0xA5: return 4;
      case 0x5B: case 0x5C: return 8;
      default: return 0;
    }
  }

  private static void BeginRecording(int id) {
    if (id == recordingId) return;
    recordingId = id;
    pendingMouse = -1;
    mouseModifiers = 0;
    pendingModifier = 0;
    modifierMask = 0;
  }

  private static void Record(int id, string kind, int code, int modifiers) {
    completedRecording = id;
    pendingMouse = -1;
    pendingModifier = 0;
    Emit(string.Format(CultureInfo.InvariantCulture, "recorded {0} {1} {2} {3}", id, kind, code, modifiers));
  }

  private static void HandleKey(uint message, int key) {
    if (key <= 0 || key >= heldKeys.Length) return;
    bool down = message == KeyDown || message == SystemKeyDown;
    bool up = message == KeyUp || message == SystemKeyUp;
    if (!down && !up) return;

    Settings current = settings;
    if (current.Recording > 0 && current.Recording != completedRecording) {
      BeginRecording(current.Recording);
      int bit = ModifierBit(key);
      if (down) {
        if (!heldKeys[key]) {
          heldKeys[key] = true;
          if (bit != 0) {
            pendingModifier = key;
            modifierMask = Modifiers() & ~bit;
          } else {
            Record(current.Recording, "key", key, Modifiers());
          }
        }
      } else {
        heldKeys[key] = false;
        if (bit != 0 && pendingModifier == key) {
          Record(current.Recording, "key", key, modifierMask);
        }
      }
      return;
    }

    if (down) {
      bool firstPress = !heldKeys[key];
      heldKeys[key] = true;
      if (firstPress && !current.Mouse && current.Code == key && current.Modifiers == (Modifiers() & ~ModifierBit(key))) {
        Emit("answer");
      }
    } else {
      heldKeys[key] = false;
    }
  }

  private static IntPtr ObserveKeyboard(int action, UIntPtr parameter, IntPtr data) {
    if (action >= 0 && data != IntPtr.Zero) {
      KeyboardEvent input = (KeyboardEvent)Marshal.PtrToStructure(data, typeof(KeyboardEvent));
      HandleKey(parameter.ToUInt32(), (int)input.VkCode);
    }
    return CallNextHookEx(IntPtr.Zero, action, parameter, data);
  }

  private static void HandleMouse(uint message, MouseEvent input) {
    Settings current = settings;

    if (message == MouseWheel) {
      if (current.Scroll && current.Window != IntPtr.Zero && IsWindowVisible(current.Window)) {
        IntPtr underCursor = WindowFromPoint(input.Point);
        IntPtr root = underCursor != IntPtr.Zero ? GetAncestor(underCursor, RootAncestor) : IntPtr.Zero;
        if (root != current.Window) {
          short wheelDelta = unchecked((short)((input.Data >> 16) & 0xFFFF));
          if (wheelDelta != 0) {
            int pixels = (int)Math.Round(-wheelDelta * 96.0 / 120.0);
            if (pixels != 0) Emit("scroll " + pixels.ToString(CultureInfo.InvariantCulture));
          }
        }
      }
      return;
    }

    int button = -1;
    bool isDown = false;
    bool isUp = false;
    switch (message) {
      case MouseLeftDown: button = 0; isDown = true; break;
      case MouseLeftUp: button = 0; isUp = true; break;
      case MouseRightDown: button = 1; isDown = true; break;
      case MouseRightUp: button = 1; isUp = true; break;
      case MouseMiddleDown: button = 2; isDown = true; break;
      case MouseMiddleUp: button = 2; isUp = true; break;
      case MouseXDown: {
        int xbtn = (int)((input.Data >> 16) & 0xFFFF);
        if (xbtn == 1 || xbtn == 2) { button = xbtn == 1 ? 3 : 4; isDown = true; }
        break;
      }
      case MouseXUp: {
        int xbtn = (int)((input.Data >> 16) & 0xFFFF);
        if (xbtn == 1 || xbtn == 2) { button = xbtn == 1 ? 3 : 4; isUp = true; }
        break;
      }
    }
    if (button < 0) return;

    if (current.Recording > 0 && current.Recording != completedRecording) {
      BeginRecording(current.Recording);
      if (isDown) {
        // Ignore clicks on the overlay's own buttons (such as "取消录入") so users can cancel safely.
        IntPtr underCursor = WindowFromPoint(input.Point);
        IntPtr root = underCursor != IntPtr.Zero ? GetAncestor(underCursor, RootAncestor) : IntPtr.Zero;
        if (button == 0 && current.Window != IntPtr.Zero && root == current.Window) return;
        pendingMouse = button;
        mouseModifiers = Modifiers();
      } else if (isUp && pendingMouse == button) {
        Record(current.Recording, "mouse", button, mouseModifiers);
      }
      return;
    }

    if (isDown && current.Mouse && current.Code == button && current.Modifiers == Modifiers()) {
      Emit("answer");
    }
  }

  private static IntPtr ObserveMouse(int action, UIntPtr parameter, IntPtr data) {
    if (action >= 0 && data != IntPtr.Zero) {
      MouseEvent input = (MouseEvent)Marshal.PtrToStructure(data, typeof(MouseEvent));
      HandleMouse(parameter.ToUInt32(), input);
    }
    return CallNextHookEx(IntPtr.Zero, action, parameter, data);
  }

  private static void RaiseAboveFullscreen(IntPtr unusedWindow, uint message, UIntPtr timer, uint tick) {
    Settings current = settings;
    IntPtr overlay = current.Window;
    if (overlay == IntPtr.Zero || !IsWindowVisible(overlay)) return;
    IntPtr foreground = GetForegroundWindow();
    if (foreground == IntPtr.Zero || foreground == overlay) return;
    IntPtr monitor = MonitorFromWindow(foreground, NearestMonitor);
    if (monitor == IntPtr.Zero) return;
    MonitorInfo info = new MonitorInfo { Size = Marshal.SizeOf(typeof(MonitorInfo)) };
    if (!GetMonitorInfo(monitor, ref info)) return;
    Rect fgRect;
    if (!GetWindowRect(foreground, out fgRect)) return;
    bool coversMonitor = fgRect.Left <= info.Bounds.Left
      && fgRect.Top <= info.Bounds.Top
      && fgRect.Right >= info.Bounds.Right
      && fgRect.Bottom >= info.Bounds.Bottom;
    if (!coversMonitor) return;
    // Check if overlay is already above the fullscreen window in Z-order.
    for (IntPtr cursor = GetWindow(foreground, PreviousWindow); cursor != IntPtr.Zero; cursor = GetWindow(cursor, PreviousWindow)) {
      if (cursor == overlay) return;
    }
    SetWindowPos(overlay, new IntPtr(-1), 0, 0, 0, 0, NoSize | NoMove | NoActivate | NoOwnerOrder | AsyncPosition);
  }

  private static void ReadSettings() {
    try {
      string line;
      while ((line = Console.ReadLine()) != null) {
        string[] parts = line.Trim().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 6) continue;
        int rec, code, mods;
        long handle;
        if (!int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out rec)) continue;
        if (!int.TryParse(parts[3], NumberStyles.Integer, CultureInfo.InvariantCulture, out code)) continue;
        if (!int.TryParse(parts[4], NumberStyles.Integer, CultureInfo.InvariantCulture, out mods)) continue;
        if (!long.TryParse(parts[5], NumberStyles.Integer, CultureInfo.InvariantCulture, out handle)) continue;
        settings = new Settings {
          Recording = rec,
          Scroll = parts[1] == "1",
          Mouse = parts[2] == "mouse",
          Code = code,
          Modifiers = mods,
          Window = new IntPtr(handle),
        };
      }
    } catch {}
    finally {
      if (threadId != 0) PostThreadMessage(threadId, Quit, UIntPtr.Zero, IntPtr.Zero);
    }
  }

  private static void WriteEvents() {
    try {
      foreach (string line in output.GetConsumingEnumerable()) {
        Console.WriteLine(line);
        Console.Out.Flush();
      }
    } catch {}
  }

  public static void Main() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
    threadId = GetCurrentThreadId();
    // Ensure this thread has a message queue before ReadSettings can post WM_QUIT.
    Message initMsg;
    PeekMessage(out initMsg, IntPtr.Zero, 0, 0, 0);

    Thread writer = new Thread(WriteEvents) { IsBackground = true };
    writer.Start();
    Thread reader = new Thread(ReadSettings) { IsBackground = true };
    reader.Start();

    keyboard = ObserveKeyboard;
    mouse = ObserveMouse;
    raiseOverlay = RaiseAboveFullscreen;

    IntPtr module = GetModuleHandle(null);
    IntPtr kbHook = SetWindowsHookEx(KeyboardHook, keyboard, module, 0);
    IntPtr msHook = SetWindowsHookEx(MouseHook, mouse, module, 0);
    UIntPtr timer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 250, raiseOverlay);

    bool ready = kbHook != IntPtr.Zero && msHook != IntPtr.Zero;
    Emit(ready ? "ready 1" : "ready 0");

    if (ready) {
      Message msg;
      while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
        DispatchMessage(ref msg);
      }
    }

    if (timer != UIntPtr.Zero) KillTimer(IntPtr.Zero, timer);
    if (kbHook != IntPtr.Zero) UnhookWindowsHookEx(kbHook);
    if (msHook != IntPtr.Zero) UnhookWindowsHookEx(msHook);
    output.CompleteAdding();
  }
}
