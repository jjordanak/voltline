#!/usr/bin/env python3
"""Headless screenshot / scripted-interaction harness for Voltline.

Runs ONE Chromium at a time across all callers (file lock), because this machine has 2 CPUs and ~3 GB of free RAM
and renders WebGL in software (SwiftShader): a frame can take 100-500 ms. Keep runs short.

Usage:
  python3 tools/shot.py --url "http://127.0.0.1:8777/index.html?debug=1" --out /tmp/vl/a.png \
      [--size 390x844] [--dpr 1] [--wait 3] [--eval "JS expr"]... [--after-eval-wait 1] \
      [--click "css selector"]... [--key Space]... [--hold-key Space:1.5] [--console] [--landscape] [--wait-ready]

Steps given on the command line run in order: --eval, --click, --key, --hold-key, --sleep N, --shot PATH (extra screenshots).
Prints console errors/page errors always; prints all console lines with --console. Exit code 1 if a page error occurred.
The local server is started automatically on port 8777 from the repo root if nothing is listening there.
"""
import argparse, fcntl, json, os, socket, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8777

def ensure_server():
    s = socket.socket()
    try:
        s.connect(("127.0.0.1", PORT)); s.close(); return
    except OSError:
        pass
    subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=ROOT,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    time.sleep(1.0)

class Steps(argparse.Action):
    def __call__(self, parser, ns, values, option_string=None):
        ns.steps = getattr(ns, "steps", None) or []
        ns.steps.append((option_string.lstrip("-"), values))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True)
    ap.add_argument("--out")
    ap.add_argument("--size", default="390x844")
    ap.add_argument("--dpr", type=float, default=1)
    ap.add_argument("--wait", type=float, default=3)
    ap.add_argument("--console", action="store_true")
    ap.add_argument("--landscape", action="store_true")
    ap.add_argument("--timeout", type=float, default=120)
    ap.add_argument("--wait-ready", action="store_true", help="after --wait, poll until window.__vl && window.__vl.ready (up to --timeout seconds)")
    for name in ("--eval", "--click", "--key", "--hold-key", "--sleep", "--shot", "--tap"):
        ap.add_argument(name, action=Steps)
    a = ap.parse_args()
    w, h = [int(v) for v in a.size.split("x")]
    if a.landscape: w, h = h, w
    ensure_server()
    from playwright.sync_api import sync_playwright
    lock = open("/tmp/voltline-browser.lock", "w")
    fcntl.flock(lock, fcntl.LOCK_EX)
    errors = []
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(args=["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"])
            ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=a.dpr, is_mobile=True, has_touch=True)
            pg = ctx.new_page()
            pg.set_default_timeout(a.timeout * 1000)
            def on_console(m):
                if a.console or m.type in ("error",): print(f"[console.{m.type}] {m.text}")
                if m.type == "error": errors.append(m.text)
            pg.on("console", on_console)
            pg.on("pageerror", lambda e: (errors.append(str(e)), print(f"[pageerror] {e}")))
            pg.goto(a.url)
            time.sleep(a.wait)
            if a.wait_ready:
                t0 = time.time()
                while time.time() - t0 < a.timeout:
                    if pg.evaluate("!!(window.__vl && window.__vl.ready)"): break
                    time.sleep(0.5)
                else:
                    print("[warn] window.__vl.ready never became true")
            for kind, val in (getattr(a, "steps", None) or []):
                if kind == "eval":
                    r = pg.evaluate(val)
                    if r is not None: print("[eval]", json.dumps(r) if not isinstance(r, str) else r)
                elif kind == "click": pg.click(val)
                elif kind == "tap":
                    x, y = [float(v) for v in val.split(",")]; pg.touchscreen.tap(x, y)
                elif kind == "key": pg.keyboard.press(val)
                elif kind == "hold-key":
                    k, t = val.split(":"); pg.keyboard.down(k); time.sleep(float(t)); pg.keyboard.up(k)
                elif kind == "sleep": time.sleep(float(val))
                elif kind == "shot": pg.screenshot(path=val); print("[shot]", val)
            if a.out:
                pg.screenshot(path=a.out); print("[shot]", a.out)
            b.close()
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)
    sys.exit(1 if errors else 0)

if __name__ == "__main__":
    main()
