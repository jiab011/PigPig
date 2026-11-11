#include <node_api.h>
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <atomic>
#include <algorithm>
#include <cmath>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>

// Passive events only. Never post or suppress events, save keystrokes, or send
// ordinary key events to JavaScript. Only a recorded binding, its activation,
// permission status, and an outside-window scroll delta cross this boundary.
namespace {
struct Binding { std::string kind = "key"; int code = 40; int modifiers = 12; std::string label = "⌘⌥ K"; };
struct Message { std::string type; Binding binding; double delta = 0; bool ready = false; };
std::mutex settingsLock;
Binding binding, pendingMouse, pendingModifier;
bool active = false, scrollEnabled = true, recording = false, mousePending = false, modifierPending = false, fnDown = false;
CGRect overlayBounds = CGRectZero;
std::thread worker;
std::atomic<bool> stopping{false}, running{false};
CFRunLoopRef loop = nullptr;
CFMachPortRef tap = nullptr;
napi_threadsafe_function callback = nullptr;
NSApplicationPresentationOptions previousPresentation = NSApplicationPresentationDefault;
bool presentationHidden = false;

void Set(napi_env env, napi_value object, const char* name, const std::string& value) {
  napi_value string; napi_create_string_utf8(env, value.c_str(), value.size(), &string); napi_set_named_property(env, object, name, string);
}
void SetNumber(napi_env env, napi_value object, const char* name, double value) {
  napi_value number; napi_create_double(env, value, &number); napi_set_named_property(env, object, name, number);
}
void Deliver(napi_env env, napi_value function, void*, void* data) {
  auto message = static_cast<Message*>(data);
  if (env && function) {
    napi_value object, undefined, result; napi_create_object(env, &object);
    Set(env, object, "type", message->type);
    if (message->type == "recorded") {
      napi_value key; napi_create_object(env, &key);
      Set(env, key, "kind", message->binding.kind); Set(env, key, "label", message->binding.label);
      SetNumber(env, key, "code", message->binding.code); SetNumber(env, key, "modifiers", message->binding.modifiers);
      napi_set_named_property(env, object, "binding", key);
    } else if (message->type == "scroll") SetNumber(env, object, "delta", message->delta);
    else if (message->type == "status") { napi_value value; napi_get_boolean(env, message->ready, &value); napi_set_named_property(env, object, "ready", value); }
    napi_get_undefined(env, &undefined); napi_call_function(env, undefined, function, 1, &object, &result);
  }
  delete message;
}
void Emit(Message* message) {
  if (!callback || napi_call_threadsafe_function(callback, message, napi_tsfn_nonblocking) != napi_ok) delete message;
}
int Modifiers(CGEventFlags flags) {
  return ((flags & kCGEventFlagMaskShift) ? 1 : 0) | ((flags & kCGEventFlagMaskControl) ? 2 : 0)
    | ((flags & kCGEventFlagMaskAlternate) ? 4 : 0) | ((flags & kCGEventFlagMaskCommand) ? 8 : 0) | (fnDown ? 16 : 0);
}
std::string KeyName(int code) {
  static const std::unordered_map<int, std::string> names = {
    {0,"A"},{1,"S"},{2,"D"},{3,"F"},{4,"H"},{5,"G"},{6,"Z"},{7,"X"},{8,"C"},{9,"V"},{11,"B"},
    {12,"Q"},{13,"W"},{14,"E"},{15,"R"},{16,"Y"},{17,"T"},{18,"1"},{19,"2"},{20,"3"},{21,"4"},{22,"6"},{23,"5"},
    {24,"="},{25,"9"},{26,"7"},{27,"-"},{28,"8"},{29,"0"},{30,"]"},{31,"O"},{32,"U"},{33,"["},{34,"I"},{35,"P"},
    {36,"Enter"},{37,"L"},{38,"J"},{39,"'"},{40,"K"},{41,";"},{42,"\\"},{43,","},{44,"/"},{45,"N"},{46,"M"},{47,"."},
    {48,"Tab"},{49,"Space"},{50,"`"},{51,"Delete"},{53,"Esc"},{54,"右 ⌘"},{55,"⌘"},{56,"⇧"},{57,"Caps Lock"},
    {58,"⌥"},{59,"⌃"},{60,"右 ⇧"},{61,"右 ⌥"},{62,"右 ⌃"},{63,"Fn"},
    {64,"F17"},{65,"小键盘 ."},{67,"小键盘 *"},{69,"小键盘 +"},{71,"Clear"},{75,"小键盘 /"},{76,"小键盘 Enter"},
    {78,"小键盘 -"},{79,"F18"},{80,"F19"},{81,"小键盘 ="},{82,"小键盘 0"},{83,"小键盘 1"},{84,"小键盘 2"},
    {85,"小键盘 3"},{86,"小键盘 4"},{87,"小键盘 5"},{88,"小键盘 6"},{89,"小键盘 7"},{91,"小键盘 8"},{92,"小键盘 9"},
    {96,"F5"},{97,"F6"},{98,"F7"},{99,"F3"},{100,"F8"},{101,"F9"},{103,"F11"},{105,"F13"},{106,"F16"},
    {107,"F14"},{109,"F10"},{111,"F12"},{113,"F15"},{114,"Help"},{115,"Home"},{116,"Page Up"},{117,"向前 Delete"},
    {118,"F4"},{119,"End"},{120,"F2"},{121,"Page Down"},{122,"F1"},{123,"←"},{124,"→"},{125,"↓"},{126,"↑"}
  };
  const auto entry = names.find(code); return entry != names.end() ? entry->second : "键 " + std::to_string(code);
}
std::string Label(const Binding& key) {
  std::string prefix;
  if (key.modifiers & 8) prefix += "⌘"; if (key.modifiers & 2) prefix += "⌃";
  if (key.modifiers & 4) prefix += "⌥"; if (key.modifiers & 1) prefix += "⇧"; if (key.modifiers & 16) prefix += "Fn ";
  if (!prefix.empty()) prefix += " ";
  if (key.kind == "mouse") {
    if (key.code == 0) return prefix + "鼠标左键"; if (key.code == 1) return prefix + "鼠标右键";
    if (key.code == 2) return prefix + "鼠标中键";
    return prefix + "鼠标侧键 " + std::to_string(key.code - 2);
  }
  if (key.kind == "media") {
    static const std::unordered_map<int,std::string> media = {{0,"音量 +"},{1,"音量 −"},{2,"亮度 +"},{3,"亮度 −"},{7,"静音"},{16,"播放/暂停"},{17,"下一首"},{18,"上一首"},{19,"快进"},{20,"快退"}};
    auto item = media.find(key.code); return prefix + (item == media.end() ? "媒体键 " + std::to_string(key.code) : item->second);
  }
  return prefix + KeyName(key.code);
}
void Record(const Binding& key) {
  binding = key; binding.label = Label(key); recording = false; mousePending = false; modifierPending = false;
  auto message = new Message; message->type = "recorded"; message->binding = binding; Emit(message);
}
CGEventRef Observe(CGEventTapProxy, CGEventType type, CGEventRef event, void*) {
  if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) { if (tap) CGEventTapEnable(tap, true); return event; }
  std::lock_guard<std::mutex> lock(settingsLock);
  if (!active) return event;
  auto flags = CGEventGetFlags(event);
  if (type == kCGEventScrollWheel) {
    if (scrollEnabled && !CGRectContainsPoint(overlayBounds, CGEventGetLocation(event))) {
      double delta = -CGEventGetIntegerValueField(event, kCGScrollWheelEventPointDeltaAxis1);
      if (!delta) delta = -CGEventGetIntegerValueField(event, kCGScrollWheelEventDeltaAxis1) * 32;
      if (delta) { auto message = new Message; message->type = "scroll"; message->delta = std::max(-1600.0, std::min(1600.0, delta)); Emit(message); }
    }
    return event;
  }
  Binding key; key.modifiers = Modifiers(flags);
  bool down = false, mouseUp = false;
  if (type == kCGEventKeyDown) {
    if (CGEventGetIntegerValueField(event, kCGKeyboardEventAutorepeat)) return event;
    key.kind = "key"; key.code = (int)CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode); down = true;
  } else if (type == kCGEventFlagsChanged) {
    key.kind = "key"; key.code = (int)CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode);
    CGEventFlags mask = 0; int bit = 0;
    switch (key.code) {
      case 54: case 55: mask = kCGEventFlagMaskCommand; bit = 8; break;
      case 56: case 60: mask = kCGEventFlagMaskShift; bit = 1; break;
      case 58: case 61: mask = kCGEventFlagMaskAlternate; bit = 4; break;
      case 59: case 62: mask = kCGEventFlagMaskControl; bit = 2; break;
      case 63: mask = kCGEventFlagMaskSecondaryFn; bit = 16; fnDown = (flags & mask) != 0; break;
      case 57: down = true; break;
      default: return event;
    }
    if (mask) down = (flags & mask) != 0;
    key.modifiers = Modifiers(flags) & ~bit;
  } else if (type == kCGEventLeftMouseDown || type == kCGEventRightMouseDown || type == kCGEventOtherMouseDown
      || type == kCGEventLeftMouseUp || type == kCGEventRightMouseUp || type == kCGEventOtherMouseUp) {
    key.kind = "mouse"; key.code = (int)CGEventGetIntegerValueField(event, kCGMouseEventButtonNumber);
    mouseUp = type == kCGEventLeftMouseUp || type == kCGEventRightMouseUp || type == kCGEventOtherMouseUp;
    down = !mouseUp;
  } else if ((uint32_t)type == 14) {
    @autoreleasepool {
      NSEvent* nativeEvent = [NSEvent eventWithCGEvent:event];
      if (nativeEvent.subtype != 8) return event;
      const auto data = nativeEvent.data1;
      if (((data >> 8) & 0xff) != 0x0a || (data & 1)) return event;
      key.kind = "media"; key.code = (int)((data >> 16) & 0xffff); down = true;
    }
  } else return event;
  if (recording) {
    if (type == kCGEventFlagsChanged && key.code != 57) {
      if (down) { pendingModifier = key; modifierPending = true; }
      else if (modifierPending && pendingModifier.code == key.code) Record(pendingModifier);
    }
    else if (down && key.kind == "mouse") { pendingMouse = key; mousePending = true; }
    else if (mouseUp && mousePending && pendingMouse.code == key.code) Record(pendingMouse);
    else if (down) Record(key);
    return event;
  }
  if (down && key.kind == binding.kind && key.code == binding.code && key.modifiers == binding.modifiers) {
    auto message = new Message; message->type = "answer"; Emit(message);
  }
  return event;
}
void StopMonitor() {
  stopping = true;
  { std::lock_guard<std::mutex> lock(settingsLock); if (loop) { CFRunLoopStop(loop); CFRunLoopWakeUp(loop); } }
  if (worker.joinable()) worker.join();
  running = false;
}
void RunMonitor() {
  CGEventMask mask = CGEventMaskBit(kCGEventKeyDown) | CGEventMaskBit(kCGEventFlagsChanged) | CGEventMaskBit(kCGEventScrollWheel)
    | CGEventMaskBit(kCGEventLeftMouseDown) | CGEventMaskBit(kCGEventRightMouseDown) | CGEventMaskBit(kCGEventOtherMouseDown)
    | CGEventMaskBit(kCGEventLeftMouseUp) | CGEventMaskBit(kCGEventRightMouseUp) | CGEventMaskBit(kCGEventOtherMouseUp) | CGEventMaskBit(14);
  tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap, kCGEventTapOptionListenOnly, mask, Observe, nullptr);
  auto status = new Message; status->type = "status"; status->ready = tap != nullptr; Emit(status);
  if (tap) {
    auto source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0);
    { std::lock_guard<std::mutex> lock(settingsLock); loop = CFRunLoopGetCurrent(); CFRetain(loop); }
    CFRunLoopAddSource(loop, source, kCFRunLoopCommonModes); CGEventTapEnable(tap, true);
    while (!stopping) CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.25, false);
    CGEventTapEnable(tap, false); CFMachPortInvalidate(tap); CFRelease(source); CFRelease(tap); tap = nullptr;
    { std::lock_guard<std::mutex> lock(settingsLock); CFRelease(loop); loop = nullptr; }
  }
  running = false; napi_release_threadsafe_function(callback, napi_tsfn_release);
}
napi_value Boolean(napi_env env, bool value) { napi_value result; napi_get_boolean(env, value, &result); return result; }
napi_value Permission(napi_env env, napi_callback_info) { return Boolean(env, CGPreflightListenEventAccess()); }
napi_value Request(napi_env env, napi_callback_info) { return Boolean(env, CGRequestListenEventAccess()); }
napi_value Presentation(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value args[1]; bool enabled = false;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (!argc || napi_get_value_bool(env, args[0], &enabled) != napi_ok || !NSApp) return Boolean(env, false);
  @try {
    if (enabled && !presentationHidden) {
      previousPresentation = NSApp.presentationOptions;
      NSApp.presentationOptions = NSApplicationPresentationHideDock | NSApplicationPresentationHideMenuBar;
    } else if (!enabled && presentationHidden) NSApp.presentationOptions = previousPresentation;
    presentationHidden = enabled;
    return Boolean(env, true);
  } @catch (NSException*) { return Boolean(env, false); }
}
napi_value Start(napi_env env, napi_callback_info info) {
  if (running) return Boolean(env, true);
  StopMonitor();
  if (!CGPreflightListenEventAccess()) return Boolean(env, false);
  size_t argc = 1; napi_value args[1], name; napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  napi_valuetype type; if (!argc || napi_typeof(env, args[0], &type) != napi_ok || type != napi_function) return Boolean(env, false);
  napi_create_string_utf8(env, "PigPig global controls", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, args[0], nullptr, name, 256, 1, nullptr, nullptr, nullptr, Deliver, &callback) != napi_ok) return Boolean(env, false);
  stopping = false; running = true; worker = std::thread(RunMonitor); return Boolean(env, true);
}
napi_value Stop(napi_env env, napi_callback_info) { StopMonitor(); return Boolean(env, true); }
bool BoolProperty(napi_env env, napi_value object, const char* key, bool fallback) {
  napi_value value; bool result; if (napi_get_named_property(env, object, key, &value) != napi_ok || napi_get_value_bool(env, value, &result) != napi_ok) return fallback; return result;
}
double NumberProperty(napi_env env, napi_value object, const char* key, double fallback) {
  napi_value value; double result; if (napi_get_named_property(env, object, key, &value) != napi_ok || napi_get_value_double(env, value, &result) != napi_ok || !std::isfinite(result)) return fallback; return result;
}
std::string StringProperty(napi_env env, napi_value object, const char* key) {
  napi_value value; char buffer[40]; size_t length;
  if (napi_get_named_property(env, object, key, &value) != napi_ok || napi_get_value_string_utf8(env, value, buffer, sizeof(buffer), &length) != napi_ok) return "";
  return std::string(buffer, length);
}
napi_value Configure(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value args[1]; napi_get_cb_info(env, info, &argc, args, nullptr, nullptr); if (!argc) return Boolean(env, false);
  std::lock_guard<std::mutex> lock(settingsLock);
  active = BoolProperty(env, args[0], "active", false); scrollEnabled = BoolProperty(env, args[0], "globalScroll", true);
  bool nextRecording = BoolProperty(env, args[0], "recording", false); if (!nextRecording) { mousePending = false; modifierPending = false; } recording = nextRecording;
  if (!active) fnDown = false;
  napi_value key, bounds;
  if (napi_get_named_property(env, args[0], "binding", &key) == napi_ok) {
    auto kind = StringProperty(env, key, "kind"); const int code = (int)NumberProperty(env, key, "code", -1), mods = (int)NumberProperty(env, key, "modifiers", -1);
    if ((kind == "key" || kind == "mouse" || kind == "media") && code >= 0 && code <= 255 && mods >= 0 && mods <= 31) { binding.kind = kind; binding.code = code; binding.modifiers = mods; }
  }
  if (napi_get_named_property(env, args[0], "bounds", &bounds) == napi_ok) overlayBounds = CGRectMake(NumberProperty(env,bounds,"x",0),NumberProperty(env,bounds,"y",0),std::max(0.0,NumberProperty(env,bounds,"width",0)),std::max(0.0,NumberProperty(env,bounds,"height",0)));
  return Boolean(env, true);
}
void Cleanup(void*) { StopMonitor(); }
}
NAPI_MODULE_INIT() {
  napi_property_descriptor properties[] = {
    {"hasPermission",nullptr,Permission,nullptr,nullptr,nullptr,napi_default,nullptr}, {"requestPermission",nullptr,Request,nullptr,nullptr,nullptr,napi_default,nullptr},
    {"start",nullptr,Start,nullptr,nullptr,nullptr,napi_default,nullptr}, {"stop",nullptr,Stop,nullptr,nullptr,nullptr,napi_default,nullptr}, {"configure",nullptr,Configure,nullptr,nullptr,nullptr,napi_default,nullptr}
    , {"setPresentation",nullptr,Presentation,nullptr,nullptr,nullptr,napi_default,nullptr}
  };
  napi_define_properties(env, exports, sizeof(properties)/sizeof(properties[0]), properties); napi_add_env_cleanup_hook(env, Cleanup, nullptr); return exports;
}
