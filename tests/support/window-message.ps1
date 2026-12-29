# Talks to the visible window of a process as Windows and keyboard programs do.
#   -Message end-session   asks as a log-off does; prints the answer (0: wait)
#   -Message close         posts WM_CLOSE
#   -Type <json>           [[backspaces, text], ...] as UniKey sends them,
#                         after a click of the mouse at -X, -Y inside the window
param([int]$ProcessId, [string]$Message, [string]$Type, [int]$X, [int]$Y)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Win {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int size);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point point);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, IntPtr extra);
  [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct Key { public ushort code, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit, Size = 40)] struct Input { [FieldOffset(0)] public uint type; [FieldOffset(8)] public Key key; }
  public static IntPtr Find(int id) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((window, data) => {
      int owner; GetWindowThreadProcessId(window, out owner);
      var name = new System.Text.StringBuilder(64); GetClassName(window, name, 64);
      if (owner == id && IsWindowVisible(window) && name.ToString() != "#32770") { found = window; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void Click(IntPtr window, int x, int y) {
    var point = new Point { x = x, y = y };
    if (!ClientToScreen(window, ref point) || !SetCursorPos(point.x, point.y)) throw new Exception("no mouse");
    mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero);
  }
  public static void Send(int backspaces, string text) {
    var list = new List<Input>();
    Action<ushort, ushort, uint> add = (code, scan, flags) => { var one = new Input { type = 1 }; one.key.code = code; one.key.scan = scan; one.key.flags = flags; list.Add(one); };
    for (int i = 0; i < backspaces; i++) { add(8, 14, 0); add(8, 14, 2); }
    foreach (char letter in text) { add(0, letter, 4); add(0, letter, 6); }
    if (SendInput((uint)list.Count, list.ToArray(), 40) != list.Count) throw new Exception("keys were refused");
  }
}
'@
$window = [Win]::Find($ProcessId)
if ($window -eq [IntPtr]::Zero) { throw 'no window' }
if ($Message -eq 'end-session') { [Win]::SendMessage($window, 0x11, [IntPtr]::Zero, [IntPtr]::Zero).ToInt64(); exit 0 }
if ($Message -eq 'close') { [void][Win]::PostMessage($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero); exit 0 }
[void][Win]::SetForegroundWindow($window)
Start-Sleep -Milliseconds 300
if ([Win]::GetForegroundWindow() -ne $window) { throw 'the app is not in front' }
[Win]::Click($window, $X, $Y)
Start-Sleep -Milliseconds 300
foreach ($step in ($Type | ConvertFrom-Json)) {
  # Never types into another program.
  if ([Win]::GetForegroundWindow() -ne $window) { throw 'the app is not in front' }
  [Win]::Send($step[0], $step[1])
  Start-Sleep -Milliseconds 15
}
