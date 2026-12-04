"""Three headless screenshots for the PBR skin: pbr orbit, pbr CCTV, points. Prints console errors. Closes the server and the browser."""
import os, subprocess, sys, time
from playwright.sync_api import sync_playwright

app = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(app, 'screenshots'); os.makedirs(out, exist_ok=True)
srv = subprocess.Popen('npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort', cwd=app, shell=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
base = 'http://127.0.0.1:4173/'
try:
    time.sleep(8)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': 1280, 'height': 720})
        logs = []
        pg.on('console', lambda m: logs.append(m.type + ' ' + m.text)); pg.on('pageerror', lambda e: logs.append('ERR ' + str(e)))
        def shot(q, view, name, peeled=False):
            pg.goto(base + q); pg.wait_for_selector('canvas', timeout=60000); pg.wait_for_timeout(5000)
            pg.evaluate(f"window.__app.getState().set({{view:'{view}', peeled:{str(peeled).lower()}}})"); pg.wait_for_timeout(3000)
            if view == 'orbit':   # zoom out so the whole room is in frame
                for _ in range(4): pg.evaluate("document.querySelector('canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:300,bubbles:true,cancelable:true}))"); pg.wait_for_timeout(200)
                pg.wait_for_timeout(1500)
            pg.screenshot(path=os.path.join(out, name)); print('saved', name)
        shot('?render=pbr', 'orbit', 'pbr-orbit.png')
        shot('?render=pbr', 'cctv', 'pbr-cctv.png')
        shot('?render=points', 'orbit', 'pbr-points.png')
        shot('?render=boxes', 'orbit', 'pbr-boxes.png')
        b.close()
        print('console:', [l for l in logs if not l.startswith('log')][:10])
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
