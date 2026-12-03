"""Throwaway: README demo script vs app (reports/probes only)."""
import json, os, subprocess, time
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__)); app = os.path.join(os.path.dirname(os.path.dirname(here)), 'app')
srv = subprocess.Popen('npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort', cwd=app, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
out = []
def log(*a):
    s = ' '.join(str(x) for x in a); out.append(s); print(s, flush=True)
try:
    time.sleep(8)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': 1280, 'height': 720}); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.goto('http://127.0.0.1:4173/?quality=low'); pg.wait_for_selector('canvas', timeout=60000); pg.wait_for_function('window.__app && window.__app.getState().model'); pg.wait_for_timeout(3000)
        S = lambda: pg.evaluate('(()=>{const s=window.__app.getState();return {view:s.view,peeled:s.peeled,playing:s.playing,time:s.time}})()')
        log('start', S(), 'hint:', pg.evaluate("document.querySelector('.hint').innerText"))
        pg.mouse.click(640, 360, button='right'); pg.wait_for_timeout(1200); log('after right-click', S(), pg.evaluate("document.querySelector('.hint').innerText"))
        pg.keyboard.press('Escape'); pg.wait_for_timeout(1000); log('after Esc', S())
        pg.keyboard.press('3'); pg.wait_for_timeout(1500); log('after 3', S())
        # first event click
        pg.evaluate("document.querySelectorAll('.evbtn')[0].click()"); pg.wait_for_timeout(500); log('first event click', S())
        # planner numbers at several door times
        pg.evaluate("window.__app.getState().set({plannerOpen:true})"); pg.wait_for_timeout(400)
        def cov():
            pg.wait_for_timeout(1500)
            return pg.evaluate("[...document.querySelectorAll('.planner table tbody tr')].map(r=>r.innerText.replace(/\\t/g,' | ')).join(' ;; ')")
        for t in (2.0, 7.0, 9.5, 24.8, 29.0):
            pg.evaluate(f"window.__app.getState().set({{time:{t}, plannerOpen:false, playing:false}})"); pg.wait_for_timeout(200)
            pg.evaluate("window.__app.getState().set({plannerOpen:true})")
            base = cov()
            pg.evaluate("window.__app.getState().set({cams: window.__app.getState().cams.map(c=>c.id==='cam2'?{...c,position:[1.2,c.position[1],2.0]}:c)})")
            moved = cov()
            pg.evaluate("window.__app.getState().set({cams: window.__app.getState().shell.cameras})"); pg.wait_for_timeout(800)
            log(f'PLANNER t={t}: before [{base}] after [{moved}]')
        # drag the camera ball for real in orbit (README: drag CAM 02 toward middle)
        log('console errors', errs[:5])
        b.close()
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    open(os.path.join(here, 'app3.out.txt'), 'w', encoding='utf-8').write('\n'.join(out))
