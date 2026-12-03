"""Dummy screenshots: mid-walk and mid-reach (demo flag ?assume=seen). Run after `npm run build`."""
import os, subprocess, time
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
        pg.goto('http://127.0.0.1:4173/?assume=seen&quality=low')
        pg.wait_for_selector('canvas', timeout=60000); pg.wait_for_timeout(5000)
        pg.keyboard.press('3'); pg.wait_for_timeout(2000)
        def shot(name, t, play_ms, az, tx, tz):
            # close orbit on the subject (test hook window.__rig)
            pg.evaluate(f'window.__app.getState().set({{time:{t}, playing:false}})'); pg.wait_for_timeout(500)
            d = pg.evaluate('window.__dummy && window.__dummy.pos')
            if d: tx, tz = d[0], d[2]
            pg.evaluate(f'(()=>{{const o=window.__rig.orbit;o.target.set({tx},0.9,{tz});o.dist=4.2;o.el=0.15;o.az={az};}})()')
            pg.wait_for_timeout(300)
            pg.evaluate('window.__app.getState().set({playing:true})'); pg.wait_for_timeout(play_ms)
            pg.evaluate('window.__app.getState().set({playing:false})'); pg.wait_for_timeout(300)
            pg.screenshot(path=os.path.join(out, name))
        shot('dummy-walk.png', 2.8, 800, 3.14, 1.5, 1.0)
        shot('dummy-reach.png', 9.0, 1800, 1.57, 1.15, 2.5)
        print('dummy', pg.evaluate('JSON.stringify(window.__dummy)'))
        print('logs', logs[:10])
        b.close()
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
