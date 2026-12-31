import android.app.UiAutomation;
import android.content.ClipData;
import android.content.Context;
import android.content.ContextWrapper;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import android.util.SparseArray;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

/**
 * 大肥鱼陪伴 · 后台无头虚拟屏守护进程（通过 app_process64 以 shell 身份运行，兼容 Android 14~16）
 * 协议：stdin 每行一条命令（TAB 分隔或简单指令），stdout 每行返回 JSON。
 */
public class DafeiyuVDisplay {
  private static final int FLAG_PUBLIC = 1;
  private static final int FLAG_OWN_CONTENT_ONLY = 8;
  private static final int FLAG_SUPPORTS_TOUCH = 64;
  private static final int FLAG_DESTROY_CONTENT_ON_REMOVAL = 256;
  private static final int FLAG_TRUSTED = 1024;
  private static final int FLAG_OWN_DISPLAY_GROUP = 2048;
  private static final int FLAG_ALWAYS_UNLOCKED = 4096;
  private static final int FLAG_OWN_FOCUS = 16384;
  private static final int FLAG_STEAL_TOP_FOCUS_DISABLED = 65536;

  private static final int FULL_FLAGS =
      FLAG_PUBLIC
      | FLAG_OWN_CONTENT_ONLY
      | FLAG_SUPPORTS_TOUCH
      | FLAG_DESTROY_CONTENT_ON_REMOVAL
      | FLAG_TRUSTED
      | FLAG_OWN_DISPLAY_GROUP
      | FLAG_ALWAYS_UNLOCKED
      | FLAG_OWN_FOCUS
      | FLAG_STEAL_TOP_FOCUS_DISABLED;

  private static final int FALLBACK_FLAGS =
      FLAG_PUBLIC
      | FLAG_OWN_CONTENT_ONLY
      | FLAG_SUPPORTS_TOUCH
      | FLAG_DESTROY_CONTENT_ON_REMOVAL
      | FLAG_TRUSTED;

  private final Object frameLock = new Object();
  private final Object readerLock = new Object();
  private VirtualDisplay virtualDisplay;
  private ImageReader imageReader;
  private HandlerThread imageThread;
  private Handler imageHandler;
  private Bitmap latestBitmap;
  private int frameCount = 0;
  private int displayId = -1;
  private int width = 720;
  private int height = 1600;
  private int density = 320;
  private int activeFlags = 0;

  private HandlerThread uiThread;
  private UiAutomation uiAutomation;
  private IBinder wakeLockToken;
  private IBinder displayWakeLockToken;
  private Object powerService;
  private Context shellContext;
  private boolean startedWhileScreenOff = false;
  private boolean keepPhysicalOff = false;
  private IBinder physicalDisplayToken;
  private Method setDisplayPowerModeMethod;

  private Object inputManagerGlobal;
  private Method injectInputMethod;
  private Method setDisplayIdMethod;

  public static void main(String[] args) {
    try {
      Looper.prepareMainLooper();
    } catch (Throwable ignored) {}
    DafeiyuVDisplay daemon = new DafeiyuVDisplay();
    daemon.runLoop();
  }

  private void runLoop() {
    initSystemRefs();
    emit("{\"event\":\"ready\",\"sdk\":" + Build.VERSION.SDK_INT + "}");
    try (BufferedReader br = new BufferedReader(new InputStreamReader(System.in, "UTF-8"))) {
      String line;
      while ((line = br.readLine()) != null) {
        line = line.trim();
        if (line.isEmpty()) continue;
        String resp = handleLine(line);
        emit(resp);
        if ("quit".equals(line) || line.startsWith("quit\t")) {
          break;
        }
      }
    } catch (Throwable t) {
      emit("{\"ok\":false,\"error\":" + jsonStr(t.toString()) + "}");
    } finally {
      cleanup();
      System.exit(0);
    }
  }

  private void emit(String json) {
    System.out.println(json);
    System.out.flush();
  }

  private void initSystemRefs() {
    try {
      Class<?> atClass = Class.forName("android.app.ActivityThread");
      Object at = atClass.getMethod("systemMain").invoke(null);
      Context sysCtx = (Context) atClass.getMethod("getSystemContext").invoke(at);
      try {
        shellContext = sysCtx.createPackageContext("com.android.shell", Context.CONTEXT_IGNORE_SECURITY);
      } catch (Throwable ignored) {
        shellContext = new ContextWrapper(sysCtx) {
          @Override
          public String getPackageName() { return "com.android.shell"; }
          public String getOpPackageName() { return "com.android.shell"; }
        };
      }
    } catch (Throwable ignored) {}

    try {
      Class<?> imgClass = Class.forName("android.hardware.input.InputManagerGlobal");
      inputManagerGlobal = imgClass.getMethod("getInstance").invoke(null);
      injectInputMethod = imgClass.getMethod("injectInputEvent", InputEvent.class, int.class);
    } catch (Throwable t) {
      try {
        Class<?> imClass = Class.forName("android.hardware.input.InputManager");
        inputManagerGlobal = imClass.getMethod("getInstance").invoke(null);
        injectInputMethod = imClass.getMethod("injectInputEvent", InputEvent.class, int.class);
      } catch (Throwable ignored) {}
    }

    try {
      setDisplayIdMethod = InputEvent.class.getMethod("setDisplayId", int.class);
    } catch (Throwable ignored) {}
  }

  private String handleLine(String line) {
    String[] parts = line.split("\t", -1);
    String cmd = parts[0];
    try {
      switch (cmd) {
        case "ping":
          return "{\"ok\":true,\"displayId\":" + displayId + ",\"frames\":" + frameCount + "}";
        case "create": {
          int w = parts.length > 1 && !parts[1].isEmpty() ? Integer.parseInt(parts[1]) : 720;
          int h = parts.length > 2 && !parts[2].isEmpty() ? Integer.parseInt(parts[2]) : 1600;
          int dpi = parts.length > 3 && !parts[3].isEmpty() ? Integer.parseInt(parts[3]) : 320;
          String name = parts.length > 4 && !parts[4].isEmpty() ? parts[4] : "dafeiyu-bg";
          boolean screenOffMode = parts.length <= 5 || !"0".equals(parts[5]);
          return cmdCreate(w, h, dpi, name, screenOffMode);
        }
        case "capture": {
          int quality = parts.length > 1 && !parts[1].isEmpty() ? Integer.parseInt(parts[1]) : 78;
          boolean includeUi = parts.length <= 2 || !"0".equals(parts[2]);
          int maxEl = parts.length > 3 && !parts[3].isEmpty() ? Integer.parseInt(parts[3]) : 45;
          return cmdCapture(quality, includeUi, maxEl);
        }
        case "tap": {
          float x = Float.parseFloat(parts[1]);
          float y = Float.parseFloat(parts[2]);
          return cmdTap(x, y);
        }
        case "swipe": {
          float x1 = Float.parseFloat(parts[1]);
          float y1 = Float.parseFloat(parts[2]);
          float x2 = Float.parseFloat(parts[3]);
          float y2 = Float.parseFloat(parts[4]);
          int dur = parts.length > 5 && !parts[5].isEmpty() ? Integer.parseInt(parts[5]) : 300;
          return cmdSwipe(x1, y1, x2, y2, dur);
        }
        case "key": {
          int code = Integer.parseInt(parts[1]);
          int meta = parts.length > 2 && !parts[2].isEmpty() ? Integer.parseInt(parts[2]) : 0;
          return cmdKey(code, meta);
        }
        case "text": {
          String b64 = parts.length > 1 ? parts[1] : "";
          String text = new String(Base64.decode(b64, Base64.DEFAULT), "UTF-8");
          return cmdText(text);
        }
        case "keepoff": {
          boolean ok = !keepPhysicalOff || applyPhysicalScreenOff();
          return "{\"ok\":true,\"physicalScreenOff\":" + (keepPhysicalOff && ok) + "}";
        }
        case "destroy": {
          cleanup();
          return "{\"ok\":true}";
        }
        case "quit": {
          cleanup();
          return "{\"ok\":true}";
        }
        default:
          return "{\"ok\":false,\"error\":" + jsonStr("unknown cmd: " + cmd) + "}";
      }
    } catch (Throwable t) {
      return "{\"ok\":false,\"error\":" + jsonStr(t.getClass().getSimpleName() + ": " + t.getMessage()) + "}";
    }
  }

  private String cmdCreate(int w, int h, int dpi, String name, boolean screenOffMode) throws Exception {
    if (virtualDisplay != null && displayId > 0) {
      return "{\"ok\":true,\"reused\":true,\"displayId\":" + displayId
          + ",\"width\":" + width + ",\"height\":" + height + ",\"density\":" + density
          + ",\"flags\":" + activeFlags + ",\"keepPhysicalOff\":" + keepPhysicalOff + "}";
    }
    this.width = w;
    this.height = h;
    this.density = dpi;

    initPowerAndDisplayControl();
    this.startedWhileScreenOff = !isDeviceInteractive();
    this.keepPhysicalOff = screenOffMode && this.startedWhileScreenOff;

    imageThread = new HandlerThread("dafeiyu-vdisplay-img");
    imageThread.start();
    imageHandler = new Handler(imageThread.getLooper());
    imageReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3);
    imageReader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
      @Override
      public void onImageAvailable(ImageReader reader) {
        drainLatestImage(reader);
      }
    }, imageHandler);

    acquirePartialWakeLock();

    Surface surface = imageReader.getSurface();
    Class<?> dmgClass = Class.forName("android.hardware.display.DisplayManagerGlobal");
    Object dmg = dmgClass.getMethod("getInstance").invoke(null);
    Class<?> vdcClass = Class.forName("android.hardware.display.VirtualDisplayConfig");
    Class<?> builderClass = Class.forName("android.hardware.display.VirtualDisplayConfig$Builder");
    Class<?> cbClass = Class.forName("android.hardware.display.VirtualDisplay$Callback");
    Class<?> mpClass = Class.forName("android.media.projection.MediaProjection");
    Method createMethod = dmgClass.getMethod(
        "createVirtualDisplay", Context.class, mpClass, vdcClass, cbClass, Executor.class);

    int[] flagCandidates = new int[] { FULL_FLAGS, FALLBACK_FLAGS, FLAG_PUBLIC | FLAG_OWN_CONTENT_ONLY | FLAG_SUPPORTS_TOUCH };
    Throwable lastErr = null;
    for (int flags : flagCandidates) {
      try {
        Constructor<?> bc = builderClass.getConstructor(String.class, int.class, int.class, int.class);
        Object builder = bc.newInstance(name, w, h, dpi);
        builderClass.getMethod("setFlags", int.class).invoke(builder, flags);
        builderClass.getMethod("setSurface", Surface.class).invoke(builder, surface);
        Object cfg = builderClass.getMethod("build").invoke(builder);
        VirtualDisplay vd = (VirtualDisplay) createMethod.invoke(dmg, shellContext, null, cfg, null, null);
        if (vd != null && vd.getDisplay() != null) {
          this.virtualDisplay = vd;
          this.displayId = vd.getDisplay().getDisplayId();
          this.activeFlags = flags;
          break;
        }
      } catch (Throwable t) {
        lastErr = t.getCause() != null ? t.getCause() : t;
      }
    }

    if (virtualDisplay == null || displayId <= 0) {
      cleanup();
      throw new RuntimeException("createVirtualDisplay failed: " + (lastErr != null ? lastErr : "null"));
    }

    String wakeInfo = wakeVirtualDisplayGroup(displayId);
    boolean physOffApplied = false;
    if (keepPhysicalOff) {
      // 在 DisplayPowerController 唤醒过渡窗口内高频压制物理 Display 0，防止背光闪亮
      for (int i = 0; i < 15; i++) {
        physOffApplied = applyPhysicalScreenOff() || physOffApplied;
        Thread.sleep(20);
      }
    }
    int dispState = virtualDisplay.getDisplay().getState();

    return "{\"ok\":true,\"displayId\":" + displayId
        + ",\"width\":" + width + ",\"height\":" + height + ",\"density\":" + density
        + ",\"flags\":" + activeFlags
        + ",\"displayState\":" + dispState
        + ",\"startedWhileScreenOff\":" + startedWhileScreenOff
        + ",\"physicalScreenOff\":" + physOffApplied
        + ",\"wakeInfo\":" + jsonStr(wakeInfo) + "}";
  }

  private void drainLatestImage(ImageReader reader) {
    Image img = null;
    Bitmap raw = null;
    Bitmap cropped = null;
    synchronized (readerLock) {
      if (reader == null || reader != imageReader) return;
      try {
        img = reader.acquireLatestImage();
        if (img == null) return;
        Image.Plane[] planes = img.getPlanes();
        if (planes == null || planes.length == 0) return;
        ByteBuffer buf = planes[0].getBuffer();
        int pixelStride = planes[0].getPixelStride();
        int rowStride = planes[0].getRowStride();
        int rowPadding = rowStride - pixelStride * width;
        int paddedW = width + (pixelStride > 0 ? rowPadding / pixelStride : 0);
        raw = Bitmap.createBitmap(paddedW, height, Bitmap.Config.ARGB_8888);
        raw.copyPixelsFromBuffer(buf);
        cropped = (paddedW == width) ? raw : Bitmap.createBitmap(raw, 0, 0, width, height);
        if (cropped != raw) {
          raw.recycle();
          raw = null;
        }
        synchronized (frameLock) {
          if (latestBitmap != null) latestBitmap.recycle();
          latestBitmap = cropped;
          cropped = null;
          frameCount++;
          frameLock.notifyAll();
        }
      } catch (Throwable ignored) {
      } finally {
        if (cropped != null) {
          try { cropped.recycle(); } catch (Throwable ignored) {}
        }
        if (raw != null) {
          try { raw.recycle(); } catch (Throwable ignored) {}
        }
        if (img != null) {
          try { img.close(); } catch (Throwable ignored) {}
        }
      }
    }
  }

  private void initPowerAndDisplayControl() {
    if (powerService == null) {
      try {
        Class<?> smClass = Class.forName("android.os.ServiceManager");
        IBinder binder = (IBinder) smClass.getMethod("getService", String.class).invoke(null, Context.POWER_SERVICE);
        Class<?> stubClass = Class.forName("android.os.IPowerManager$Stub");
        powerService = stubClass.getMethod("asInterface", IBinder.class).invoke(null, binder);
      } catch (Throwable ignored) {}
    }
    if (physicalDisplayToken == null) {
      try {
        Class<?> clf = Class.forName("com.android.internal.os.ClassLoaderFactory");
        Method create = clf.getDeclaredMethod("createClassLoader",
            String.class, String.class, String.class, ClassLoader.class, int.class, boolean.class, String.class);
        ClassLoader cl = (ClassLoader) create.invoke(null,
            "/system/framework/services.jar", null, null, ClassLoader.getSystemClassLoader(), 0, true, null);
        Class<?> dc = cl.loadClass("com.android.server.display.DisplayControl");
        try {
          Method loadLib = Runtime.class.getDeclaredMethod("loadLibrary0", Class.class, String.class);
          loadLib.setAccessible(true);
          loadLib.invoke(Runtime.getRuntime(), dc, "android_servers");
        } catch (Throwable ignored) {}
        long[] ids = (long[]) dc.getMethod("getPhysicalDisplayIds").invoke(null);
        if (ids != null && ids.length > 0) {
          physicalDisplayToken = (IBinder) dc.getMethod("getPhysicalDisplayToken", long.class).invoke(null, ids[0]);
        }
        Class<?> sc = Class.forName("android.view.SurfaceControl");
        setDisplayPowerModeMethod = sc.getMethod("setDisplayPowerMode", IBinder.class, int.class);
      } catch (Throwable ignored) {}
    }
  }

  private boolean isDeviceInteractive() {
    try {
      if (powerService != null) {
        Object res = powerService.getClass().getMethod("isInteractive").invoke(powerService);
        if (res instanceof Boolean) return (Boolean) res;
      }
    } catch (Throwable ignored) {}
    return true;
  }

  private boolean applyPhysicalScreenOff() {
    if (physicalDisplayToken == null || setDisplayPowerModeMethod == null) return false;
    // 若用户在后台运行期间主动点亮并解锁了物理主屏，不再强行黑屏干扰用户
    if (!startedWhileScreenOff) return false;
    try {
      setDisplayPowerModeMethod.invoke(null, physicalDisplayToken, 0); // POWER_MODE_OFF
      return true;
    } catch (Throwable ignored) {
      return false;
    }
  }

  private void putDeviceBackToSleepIfNeeded() {
    if (!startedWhileScreenOff || powerService == null) return;
    // 若物理主屏此时已经处于用户交互唤醒态且不再要求息屏，不强制熄屏
    if (!keepPhysicalOff) {
      startedWhileScreenOff = false;
      return;
    }
    try {
      Method m = powerService.getClass().getMethod("goToSleep", long.class, int.class, int.class);
      m.invoke(powerService, SystemClock.uptimeMillis(), 0, 0);
    } catch (Throwable ignored) {}
    startedWhileScreenOff = false;
    keepPhysicalOff = false;
  }

  private String cmdCapture(int quality, boolean includeUi, int maxElements) throws Exception {
    if (displayId <= 0 || imageReader == null) {
      return "{\"ok\":false,\"error\":\"virtual display not created\"}";
    }
    if (keepPhysicalOff) applyPhysicalScreenOff();
    drainLatestImage(imageReader);
    Bitmap snap = null;
    int fc;
    synchronized (frameLock) {
      if (latestBitmap == null) {
        try { frameLock.wait(800); } catch (InterruptedException ignored) {}
      }
      if (latestBitmap != null) {
        snap = latestBitmap.copy(Bitmap.Config.ARGB_8888, false);
      }
      fc = frameCount;
    }

    String imgB64 = "";
    boolean nonBlack = false;
    if (snap != null) {
      try {
        // 抽样检查是否非全黑帧
        int stepX = Math.max(1, snap.getWidth() / 16);
        int stepY = Math.max(1, snap.getHeight() / 16);
        outer:
        for (int y = stepY; y < snap.getHeight(); y += stepY) {
          for (int x = stepX; x < snap.getWidth(); x += stepX) {
            int px = snap.getPixel(x, y);
            if (((px >> 16) & 0xFF) > 4 || ((px >> 8) & 0xFF) > 4 || (px & 0xFF) > 4) {
              nonBlack = true;
              break outer;
            }
          }
        }
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        snap.compress(Bitmap.CompressFormat.JPEG, Math.max(30, Math.min(95, quality)), baos);
        imgB64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
      } finally {
        try { snap.recycle(); } catch (Throwable ignored) {}
      }
    }

    StringBuilder uiJson = new StringBuilder("[");
    String uiErr = "";
    if (includeUi) {
      try {
        List<String> els = dumpDisplayUiElements(displayId, maxElements);
        for (int i = 0; i < els.size(); i++) {
          if (i > 0) uiJson.append(',');
          uiJson.append(els.get(i));
        }
      } catch (Throwable t) {
        uiErr = t.getClass().getSimpleName() + ": " + t.getMessage();
      }
    }
    uiJson.append(']');

    StringBuilder sb = new StringBuilder();
    sb.append("{\"ok\":true,\"displayId\":").append(displayId)
      .append(",\"width\":").append(width)
      .append(",\"height\":").append(height)
      .append(",\"frameCount\":").append(fc)
      .append(",\"nonBlack\":").append(nonBlack)
      .append(",\"imageBase64\":").append(jsonStr(imgB64))
      .append(",\"elements\":").append(uiJson);
    if (!uiErr.isEmpty()) {
      sb.append(",\"uiError\":").append(jsonStr(uiErr));
    }
    sb.append('}');
    return sb.toString();
  }

  private void ensureUiAutomation() throws Exception {
    if (uiAutomation != null) return;
    HandlerThread thread = new HandlerThread("dafeiyu-uiauto");
    thread.start();
    try {
      Class<?> connClass = Class.forName("android.app.UiAutomationConnection");
      Object conn = connClass.getConstructor().newInstance();
      Class<?> iConnClass = Class.forName("android.app.IUiAutomationConnection");
      Constructor<UiAutomation> ctor = UiAutomation.class.getConstructor(Looper.class, iConnClass);
      UiAutomation ua = ctor.newInstance(thread.getLooper(), conn);
      UiAutomation.class.getMethod("connect").invoke(ua);
      try {
        android.accessibilityservice.AccessibilityServiceInfo info = ua.getServiceInfo();
        if (info != null) {
          info.flags |= android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
              | android.accessibilityservice.AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS
              | android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
          ua.setServiceInfo(info);
        }
      } catch (Throwable ignored) {}
      this.uiThread = thread;
      this.uiAutomation = ua;
    } catch (Exception ex) {
      try { thread.quitSafely(); } catch (Throwable ignored) {}
      throw ex;
    }
  }

  @SuppressWarnings("unchecked")
  private List<String> dumpDisplayUiElements(int targetDisplayId, int maxElements) throws Exception {
    ensureUiAutomation();
    List<String> out = new ArrayList<>();
    Method getAll = UiAutomation.class.getMethod("getWindowsOnAllDisplays");
    SparseArray<List<AccessibilityWindowInfo>> all =
        (SparseArray<List<AccessibilityWindowInfo>>) getAll.invoke(uiAutomation);
    if (all == null) return out;
    List<AccessibilityWindowInfo> windows = all.get(targetDisplayId);
    if (windows == null || windows.isEmpty()) return out;

    int[] counter = new int[] { 0 };
    for (AccessibilityWindowInfo win : windows) {
      if (win == null) continue;
      AccessibilityNodeInfo root = win.getRoot();
      if (root == null) continue;
      try {
        collectNodes(root, out, counter, maxElements, 0);
      } finally {
        try { root.recycle(); } catch (Throwable ignored) {}
      }
      if (counter[0] >= maxElements) break;
    }
    return out;
  }

  private void collectNodes(AccessibilityNodeInfo node, List<String> out, int[] counter, int maxElements, int depth) {
    if (node == null || counter[0] >= maxElements || depth > 32) return;
    if (!node.isVisibleToUser()) return;

    boolean isPwd = node.isPassword();
    CharSequence textCs = isPwd ? null : node.getText();
    CharSequence descCs = isPwd ? null : node.getContentDescription();
    String text = textCs != null ? textCs.toString().trim() : "";
    String desc = descCs != null ? descCs.toString().trim() : "";
    String resId = node.getViewIdResourceName() != null ? node.getViewIdResourceName() : "";
    String pkgName = node.getPackageName() != null ? node.getPackageName().toString() : "";
    boolean clickable = node.isClickable();
    boolean editable = node.isEditable();
    Rect r = new Rect();
    node.getBoundsInScreen(r);

    if (r.width() > 0 && r.height() > 0 && (isPwd || clickable || editable || !text.isEmpty() || !desc.isEmpty())) {
      String label = isPwd ? "[密码框]" : (!text.isEmpty() ? text : (!desc.isEmpty() ? desc : (editable ? "输入框" : "")));
      if (!label.isEmpty()) {
        if (label.length() > 60) label = label.substring(0, 60);
        int idx = ++counter[0];
        int cx = (r.left + r.right) / 2;
        int cy = (r.top + r.bottom) / 2;
        out.add("{\"index\":" + idx
            + ",\"label\":" + jsonStr(label)
            + ",\"clickable\":" + clickable
            + ",\"editable\":" + editable
            + ",\"password\":" + isPwd
            + ",\"resourceId\":" + jsonStr(resId)
            + ",\"packageName\":" + jsonStr(pkgName)
            + ",\"x\":" + cx
            + ",\"y\":" + cy
            + ",\"bounds\":" + jsonStr("[" + r.left + "," + r.top + "][" + r.right + "," + r.bottom + "]")
            + "}");
      }
    }

    int count = node.getChildCount();
    for (int i = 0; i < count && counter[0] < maxElements; i++) {
      AccessibilityNodeInfo child = node.getChild(i);
      if (child == null) continue;
      try {
        collectNodes(child, out, counter, maxElements, depth + 1);
      } finally {
        try { child.recycle(); } catch (Throwable ignored) {}
      }
    }
  }

  private void inject(InputEvent ev) throws Exception {
    if (setDisplayIdMethod != null && displayId > 0) {
      setDisplayIdMethod.invoke(ev, displayId);
    }
    injectInputMethod.invoke(inputManagerGlobal, ev, 2); // INJECT_INPUT_EVENT_MODE_WAIT_FOR_FINISH
    if (keepPhysicalOff) applyPhysicalScreenOff();
  }

  private String cmdTap(float x, float y) throws Exception {
    if (displayId <= 0) return "{\"ok\":false,\"error\":\"virtual display not created\"}";
    long downTime = SystemClock.uptimeMillis();
    MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
    down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    try { inject(down); } finally { down.recycle(); }

    Thread.sleep(40);
    long upTime = SystemClock.uptimeMillis();
    MotionEvent up = MotionEvent.obtain(downTime, upTime, MotionEvent.ACTION_UP, x, y, 0);
    up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    try { inject(up); } finally { up.recycle(); }
    return "{\"ok\":true,\"action\":\"tap\",\"x\":" + Math.round(x) + ",\"y\":" + Math.round(y) + "}";
  }

  private String cmdSwipe(float x1, float y1, float x2, float y2, int durationMs) throws Exception {
    if (displayId <= 0) return "{\"ok\":false,\"error\":\"virtual display not created\"}";
    int dur = Math.max(80, Math.min(2000, durationMs));
    int steps = Math.max(6, Math.min(25, dur / 20));
    long downTime = SystemClock.uptimeMillis();

    MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x1, y1, 0);
    down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    try { inject(down); } finally { down.recycle(); }

    for (int i = 1; i <= steps; i++) {
      Thread.sleep(Math.max(5, dur / steps));
      float frac = (float) i / steps;
      float cx = x1 + (x2 - x1) * frac;
      float cy = y1 + (y2 - y1) * frac;
      long t = SystemClock.uptimeMillis();
      MotionEvent move = MotionEvent.obtain(downTime, t, MotionEvent.ACTION_MOVE, cx, cy, 0);
      move.setSource(InputDevice.SOURCE_TOUCHSCREEN);
      try { inject(move); } finally { move.recycle(); }
    }

    long upTime = SystemClock.uptimeMillis();
    MotionEvent up = MotionEvent.obtain(downTime, upTime, MotionEvent.ACTION_UP, x2, y2, 0);
    up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    try { inject(up); } finally { up.recycle(); }
    return "{\"ok\":true,\"action\":\"swipe\"}";
  }

  private String cmdKey(int keyCode, int metaState) throws Exception {
    if (displayId <= 0) return "{\"ok\":false,\"error\":\"virtual display not created\"}";
    long now = SystemClock.uptimeMillis();
    KeyEvent down = new KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0, metaState,
        KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD);
    KeyEvent up = new KeyEvent(now, now + 20, KeyEvent.ACTION_UP, keyCode, 0, metaState,
        KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD);
    inject(down);
    inject(up);
    return "{\"ok\":true,\"action\":\"key\",\"keyCode\":" + keyCode + "}";
  }

  private String cmdText(String text) throws Exception {
    if (displayId <= 0) return "{\"ok\":false,\"error\":\"virtual display not created\"}";
    if (text == null || text.isEmpty()) return "{\"ok\":false,\"error\":\"empty text\"}";

    // 通过系统 IClipboard 写入剪贴板并向虚拟屏注入 KEYCODE_PASTE (279)，天然支持中文/Emoji
    boolean clipped = false;
    try {
      Class<?> smClass = Class.forName("android.os.ServiceManager");
      IBinder binder = (IBinder) smClass.getMethod("getService", String.class).invoke(null, "clipboard");
      Class<?> stubClass = Class.forName("android.content.IClipboard$Stub");
      Object clipSvc = stubClass.getMethod("asInterface", IBinder.class).invoke(null, binder);
      ClipData clip = ClipData.newPlainText("dafeiyu", text);
      Method setClip = clipSvc.getClass().getMethod(
          "setPrimaryClip", ClipData.class, String.class, String.class, int.class, int.class);
      setClip.invoke(clipSvc, clip, "com.android.shell", null, 0, 0);
      clipped = true;
    } catch (Throwable ignored) {}

    if (clipped) {
      Thread.sleep(50);
      cmdKey(279, 0); // KEYCODE_PASTE
      return "{\"ok\":true,\"action\":\"text\",\"method\":\"clipboard_paste\"}";
    }

    // 纯 ASCII 降级逐字符按键注入
    KeyCharacterMap kcm = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD);
    KeyEvent[] events = kcm.getEvents(text.toCharArray());
    if (events != null) {
      for (KeyEvent ev : events) inject(ev);
      return "{\"ok\":true,\"action\":\"text\",\"method\":\"key_events\"}";
    }
    return "{\"ok\":false,\"error\":\"clipboard unavailable and non-ascii text\"}";
  }

  private void acquirePartialWakeLock() {
    if (wakeLockToken != null) return;
    try {
      Class<?> smClass = Class.forName("android.os.ServiceManager");
      IBinder binder = (IBinder) smClass.getMethod("getService", String.class).invoke(null, Context.POWER_SERVICE);
      Class<?> stubClass = Class.forName("android.os.IPowerManager$Stub");
      powerService = stubClass.getMethod("asInterface", IBinder.class).invoke(null, binder);
      wakeLockToken = new Binder();
      // acquireWakeLockAsync(IBinder lock, int flags, String tag, String packageName, WorkSource ws, String historyTag)
      Method m = powerService.getClass().getMethod(
          "acquireWakeLockAsync", IBinder.class, int.class, String.class, String.class,
          Class.forName("android.os.WorkSource"), String.class);
      m.invoke(powerService, wakeLockToken, PowerManager.PARTIAL_WAKE_LOCK, "dafeiyu:vdisplay", "com.android.shell", null, null);
    } catch (Throwable ignored) {
      wakeLockToken = null;
    }
  }

  private String wakeVirtualDisplayGroup(int targetDisplayId) {
    StringBuilder info = new StringBuilder();
    try {
      if (powerService == null) {
        Class<?> smClass = Class.forName("android.os.ServiceManager");
        IBinder binder = (IBinder) smClass.getMethod("getService", String.class).invoke(null, Context.POWER_SERVICE);
        Class<?> stubClass = Class.forName("android.os.IPowerManager$Stub");
        powerService = stubClass.getMethod("asInterface", IBinder.class).invoke(null, binder);
      }
      // 1. 仅唤醒该虚拟屏对应的独立 DisplayGroup（不触碰物理 Display 0）
      try {
        Method wakeWithDid = powerService.getClass().getMethod(
            "wakeUpWithDisplayId", long.class, int.class, String.class, String.class, int.class);
        wakeWithDid.invoke(powerService, SystemClock.uptimeMillis(), 2, "dafeiyu:vdisplay", "com.android.shell", targetDisplayId);
        info.append("wakeUpWithDisplayId=ok;");
      } catch (Throwable t) {
        Throwable c = t.getCause() != null ? t.getCause() : t;
        info.append("wakeUpWithDisplayId=").append(c.getClass().getSimpleName()).append(':').append(c.getMessage()).append(';');
      }

      // 2. 持有该虚拟屏专属的 SCREEN_BRIGHT_WAKE_LOCK（不带 ACQUIRE_CAUSES_WAKEUP，避免唤醒物理主屏 0）
      try {
        displayWakeLockToken = new Binder();
        Class<?> cbClass = Class.forName("android.os.IWakeLockCallback");
        Method acq = powerService.getClass().getMethod(
            "acquireWakeLock", IBinder.class, int.class, String.class, String.class,
            Class.forName("android.os.WorkSource"), String.class, int.class, cbClass);
        int flags = PowerManager.SCREEN_BRIGHT_WAKE_LOCK;
        acq.invoke(powerService, displayWakeLockToken, flags, "dafeiyu:vdisplay:screen", "com.android.shell", null, null, targetDisplayId, null);
        info.append("displayWakeLock=ok;");
      } catch (Throwable t) {
        displayWakeLockToken = null;
        Throwable c = t.getCause() != null ? t.getCause() : t;
        info.append("displayWakeLock=").append(c.getClass().getSimpleName()).append(':').append(c.getMessage()).append(';');
      }

      // 3. 触发一次该虚拟屏的 userActivity 保活
      try {
        Method ua = powerService.getClass().getMethod("userActivity", int.class, long.class, int.class, int.class);
        ua.invoke(powerService, targetDisplayId, SystemClock.uptimeMillis(), 0, 0);
        info.append("userActivity=ok;");
      } catch (Throwable ignored) {}
    } catch (Throwable t) {
      info.append("err=").append(t.getMessage());
    }
    return info.toString();
  }

  private void releasePartialWakeLock() {
    if (powerService == null) return;
    if (displayWakeLockToken != null) {
      try {
        Method m = powerService.getClass().getMethod("releaseWakeLock", IBinder.class, int.class);
        m.invoke(powerService, displayWakeLockToken, 0);
      } catch (Throwable ignored) {}
      displayWakeLockToken = null;
    }
    if (wakeLockToken != null) {
      try {
        Method m = powerService.getClass().getMethod("releaseWakeLockAsync", IBinder.class, int.class);
        m.invoke(powerService, wakeLockToken, 0);
      } catch (Throwable ignored) {}
      wakeLockToken = null;
    }
  }

  private void cleanup() {
    releasePartialWakeLock();
    if (uiAutomation != null) {
      try { UiAutomation.class.getMethod("disconnect").invoke(uiAutomation); } catch (Throwable ignored) {}
      uiAutomation = null;
    }
    if (uiThread != null) {
      try { uiThread.quitSafely(); } catch (Throwable ignored) {}
      uiThread = null;
    }
    if (virtualDisplay != null) {
      try { virtualDisplay.release(); } catch (Throwable ignored) {}
      virtualDisplay = null;
    }
    displayId = -1;
    synchronized (readerLock) {
      if (imageReader != null) {
        try { imageReader.close(); } catch (Throwable ignored) {}
        imageReader = null;
      }
    }
    if (imageThread != null) {
      try { imageThread.quitSafely(); } catch (Throwable ignored) {}
      imageThread = null;
    }
    synchronized (frameLock) {
      if (latestBitmap != null) {
        latestBitmap.recycle();
        latestBitmap = null;
      }
      frameCount = 0;
    }
    putDeviceBackToSleepIfNeeded();
  }

  private static String jsonStr(String s) {
    if (s == null) return "\"\"";
    StringBuilder sb = new StringBuilder(s.length() + 2);
    sb.append('"');
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      switch (c) {
        case '"': sb.append("\\\""); break;
        case '\\': sb.append("\\\\"); break;
        case '\n': sb.append("\\n"); break;
        case '\r': sb.append("\\r"); break;
        case '\t': sb.append("\\t"); break;
        default:
          if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
          else sb.append(c);
      }
    }
    sb.append('"');
    return sb.toString();
  }
}
