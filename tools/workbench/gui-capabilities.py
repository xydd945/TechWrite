"""Opt-in display checks. No input events, screen capture or user projects.
Outputs only controlled names, negotiated protocol versions and status codes.
"""
import ctypes as c
import os
import shutil
import subprocess
import sys
import tempfile


def report(key, result):
    print("DW_CAP", key, result, flush=True)


def test(name, argv, timeout=10):
    if not shutil.which(argv[0]):
        report(name, "unavailable")
        return False
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=timeout)
    except subprocess.TimeoutExpired:
        report(name, "timeout")
        return False
    report(name, "ok" if result.returncode == 0 else "failed")
    return result.returncode == 0


# The harness may supply the Java 8 bytecode built from DisplayCheck.java.
JAVA_CLASS = None


def run():
    x11 = c.CDLL("libX11.so.6")
    x11.XOpenDisplay.restype = c.c_void_p
    display = c.c_void_p(x11.XOpenDisplay(None))
    if not display:
        raise RuntimeError("no DISPLAY")
    try:
        xi = c.CDLL("libXi.so.6")
        xi.XIQueryVersion.argtypes = [c.c_void_p, c.POINTER(c.c_int), c.POINTER(c.c_int)]
        major, minor = c.c_int(2), c.c_int(4)
        rc = xi.XIQueryVersion(display, c.byref(major), c.byref(minor))
        report("XIQueryVersion", "%d.%d" % (major.value, minor.value) if not rc else "failed")
        for name in ["GLX", "RENDER", "RANDR", "SHAPE", "XKEYBOARD"]:
            args = [c.c_int() for _ in range(3)]
            known = x11.XQueryExtension(display, name.encode(), *[c.byref(v) for v in args])
            report(name, "advertised" if known else "absent")
    finally:
        x11.XCloseDisplay(display)

    test("xterm", ["xterm", "-geometry", "20x3", "-title", "DigWriter X11 check",
                   "-e", "/bin/sh", "-c", "printf ok > xterm-ready"])
    report("xtermChild", "ok" if os.path.isfile("xterm-ready") else "unavailable")
    # Check only installed runtimes, never install packages on a user's host.
    import ctypes.util
    for name in ("tk", "Qt5Widgets", "Qt6Widgets", "QtGui", "gtk-3", "gtk-x11-2.0"):
        report("lib"+name.replace("-","").replace(".",""), "installed" if ctypes.util.find_library(name) else "unavailable")
    for command in ("java","javac","wish","qmake","qmlscene","g++","python3"):
        report("has"+command.replace("+","p"),"installed" if shutil.which(command) else "unavailable")
    tk = subprocess.call([sys.executable, "-c", "import tkinter"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)==0
    if tk:
        test("Tk", [sys.executable, "-c", "import tkinter as t;w=t.Tk();w.title('DigWriter');w.update();assert w.winfo_ismapped();w.destroy()"])
    else:
        report("tkinter","unavailable")
    with open("probe.tcl","w") as out:
        out.write("wm title . DigWriter\\nupdate\\nif {![winfo ismapped .]} {exit 3}\\nexit 0\\n")
    test("TkWish",["wish","probe.tcl"])
    test("GTK3", [sys.executable, "-c", """import ctypes as c
g=c.CDLL("libgtk-3.so.0")
assert g.gtk_init_check(None,None)
g.gtk_window_new.restype=c.c_void_p
w=c.c_void_p(g.gtk_window_new(0))
g.gtk_widget_show_all(w)
while g.gtk_events_pending(): g.gtk_main_iteration_do(0)
assert g.gtk_widget_get_mapped(w)
g.gtk_widget_destroy(w)"""])
    if JAVA_CLASS and shutil.which("java"):
        with open("DisplayCheck.class","wb") as out:
            out.write(JAVA_CLASS)
        command=["java", "-Duser.home="+os.getcwd(), "-cp", ".", "DisplayCheck"]
        try:
            proc=subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=10)
            if proc.returncode==0:
                report("Swing","ok")
            else:
                flags=[(b"UnsupportedClassVersionError","classVersion"),(b"HeadlessException","headless"),
                       (b"libawt_xawt","noGUIRuntime"),(b"libXext","noXext"),
                       (b"UnsatisfiedLinkError","missingNative"),(b"AWTError","awtError"),
                       (b"ClassFormatError","classFormat"),(b"NoClassDefFoundError","noClass"),
                       (b"Could not find or load main class","classpath")]
                result=next((label for key,label in flags if key in proc.stdout),"other")
                report("Swing","failed")
                report(result,"detected")
                if result=="headless":
                    test("SwingX11",["java","-Djava.awt.headless=false"]+command[1:])
        except subprocess.TimeoutExpired:
            report("Swing","timeout")
    elif shutil.which("javac") and shutil.which("java"):
        with open("DisplayCheck.java", "w") as out:
            out.write("""import javax.swing.*;
class DisplayCheck { public static void main(String[] a) throws Exception {
  SwingUtilities.invokeAndWait(() -> { JFrame f=new JFrame("DigWriter");
    f.setSize(148,72);f.setVisible(true);if(!f.isShowing())throw new IllegalStateException();f.dispose(); });
}}""")
        if test("Javac", ["javac", "DisplayCheck.java"]):
            test("Swing", ["java", "-Duser.home="+os.getcwd(), "-cp", ".", "DisplayCheck"])
    else:
        report("Swing", "unavailable")

    # Prefer an actual Qt window. Never substitute a console-only Qt tool.
    qt = False
    for lib in ("PyQt6", "PyQt5", "PySide6", "PySide2"):
        if subprocess.call([sys.executable,"-c","import "+lib],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL):
            continue
        qt = test(lib,[sys.executable, "-c", "from "+lib+".QtWidgets import QApplication,QWidget; a=QApplication([]); w=QWidget(); w.show(); a.processEvents(); assert w.isVisible(); w.close()"])
        if qt:
            break
    if not qt and shutil.which("pkg-config") and shutil.which("g++"):
        import shlex
        for lib in ("Qt6Widgets", "Qt5Widgets", "QtGui"):
            flags = subprocess.run(["pkg-config", "--cflags", "--libs", lib], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            if flags.returncode:
                continue
            with open("qt.cpp", "w") as out:
                out.write("""#include <QApplication>
#include <QWidget>
int main(int n,char** a){QApplication app(n,a);QWidget w;w.show();app.processEvents();return w.isVisible()?0:2;}""")
            std="-std=c++17" if lib=="Qt6Widgets" else "-std=c++11"
            if test("QtCompile",["g++",std,"-fPIC","-o","qt","qt.cpp"]+shlex.split(flags.stdout.decode()),20):
                qt = test(lib,["./qt"])
            break
    if not qt:
        report("QtSample","unavailable")
    test("glxinfo", ["glxinfo","-B"])


with tempfile.TemporaryDirectory(prefix="dw-xi-",dir="/tmp") as scratch:
    os.environ["XAUTHORITY"]=os.environ.get("XAUTHORITY") or os.path.join(os.environ["HOME"],".Xauthority")
    os.environ.update(HOME=scratch,TMPDIR=scratch,XDG_CACHE_HOME=scratch,XDG_CONFIG_HOME=scratch)
    os.chdir(scratch)
    try:
        run()
    finally:
        os.chdir("/")
report("cleanup","ok")
