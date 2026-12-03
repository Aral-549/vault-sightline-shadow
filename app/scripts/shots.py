"""Screenshots of the built app (run `npm run build` first). Starts vite preview itself and closes everything after.
Usage: python scripts/shots.py"""
import os, subprocess, sys, time
from playwright.sync_api import sync_playwright

app = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(app, 'screenshots'); os.makedirs(out, exist_ok=True)
srv = subprocess.Popen('npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort', cwd=app, shell=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    time.sleep(8)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': 1280, 'height': 720})
        logs = []
        pg.on('console', lambda m: logs.append(m.text)); pg.on('pageerror', lambda e: logs.append('ERR ' + str(e)))
        pg.goto('http://127.0.0.1:4173/?quality=low' if '--low' in sys.argv else 'http://127.0.0.1:4173/')
        pg.wait_for_selector('canvas', timeout=60000)
        pg.wait_for_timeout(6000)
        pg.screenshot(path=os.path.join(out, 'cctv.png'))
        # mid-peel: right-click, shoot at ~150 ms
        pg.mouse.click(640, 400, button='right')
        pg.wait_for_timeout(150)
        pg.screenshot(path=os.path.join(out, 'peel-mid.png'))
        pg.wait_for_timeout(600)
        pg.screenshot(path=os.path.join(out, 'peel-done.png'))
        pg.keyboard.press('Escape'); pg.wait_for_timeout(800)
        print('mode after Esc', pg.evaluate('window.__rig.mode'))
        pg.keyboard.press('3'); pg.wait_for_timeout(2500)
        pg.screenshot(path=os.path.join(out, 'orbit.png'))
        pg.keyboard.press('2'); pg.wait_for_timeout(2500)
        pg.keyboard.down('KeyW'); pg.wait_for_timeout(500); pg.keyboard.up('KeyW'); pg.wait_for_timeout(300)
        pg.screenshot(path=os.path.join(out, 'pov.png'))
        print('logs', logs[:10])
        b.close()
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
