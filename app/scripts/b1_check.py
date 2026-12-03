"""App checks for adversarial-2 B1, M1, M2, M3a, M4, M5, M6. Run after `npm run build`. Exit code 1 when a check fails.
Serves changed copies of the data through request intercepts (files in data/ are not edited). Closes the preview server and the browser."""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

app = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
root = os.path.dirname(app)
out = os.path.join(app, 'screenshots'); os.makedirs(out, exist_ok=True)
scen = json.load(open(os.path.join(root, 'data', 'scenario', 'scenario.json'), encoding='utf-8'))
shell = json.load(open(os.path.join(root, 'data', 'scene', 'room-shell.json'), encoding='utf-8'))
srv = subprocess.Popen('npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort', cwd=app, shell=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
URL = 'http://127.0.0.1:4173/?quality=low'
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
try:
    time.sleep(8)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': 1280, 'height': 720})
        logs = []
        pg.on('console', lambda m: logs.append(m.text)); pg.on('pageerror', lambda e: logs.append('ERR ' + str(e)))
        S = lambda name: pg.screenshot(path=os.path.join(out, name))
        text = lambda: pg.inner_text('body')
        def serve(scenario=None, room=None):
            pg.unroute_all()
            if scenario is not None:
                pg.route('**/scenario.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(scenario)))
            if room is not None:
                pg.route('**/room-shell.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(room)))
        def load(url=URL):
            pg.goto(url); pg.wait_for_selector('canvas', timeout=60000); pg.wait_for_timeout(4500)

        # ---- B1: scale mismatch, scenario says 1.2, scene says 1.0 GUESS
        bad = json.loads(json.dumps(scen)); bad['scaleRef']['factorApplied'] = 1.2
        serve(bad); load(); pg.wait_for_timeout(800)
        for t in (0, 9.5, 22.5):
            pg.evaluate(f'window.__app.getState().set({{time:{t}, playing:false}})'); pg.wait_for_timeout(400)
            tx = text()
            check(f'B1 no "No gap" at {t}s', 'No gap' not in tx)
            check(f'B1 no "no data at this time" at {t}s', 'no data at this time' not in tx)
            check(f'B1 no "Showing the last valid result" at {t}s', 'Showing the last valid result' not in tx)
        tx = text()
        check('B1 says events not computed with the code', 'Events not computed' in tx and 'SCALE_MISMATCH' in tx)
        check('B1 no event list entries', 'Hands not observed' not in tx and 'Subject not observed' not in tx)
        S('f4-events-not-computed.png')

        # ---- M1: scale note follows the basis and the data
        meas = json.loads(json.dumps(shell)); meas['pointsTransform']['scaleRef']['basis'] = 'MEASURED'
        sm = json.loads(json.dumps(scen)); sm['scaleRef']['basis'] = 'MEASURED'
        serve(sm, meas); load()
        tx = text()
        check('M1 no GUESS note when basis is MEASURED', 'GUESS' not in tx and 'Scale basis: MEASURED' in tx, tx[tx.find('Scale'):tx.find('Scale') + 60].replace('\n', ' '))
        nou = json.loads(json.dumps(shell)); nou['pointsTransform'].pop('scaleUncertainty', None)
        serve(None, nou); load()
        tx = text()
        check('M1 missing uncertainty says unknown, no silent 20 %', 'uncertainty unknown' in tx and '20%' not in tx)
        serve(); load()
        tx = text()
        check('M1 GUESS data shows the GUESS note with its own uncertainty', 'Scale is a GUESS (+/-20%)' in tx)
        check('M2 aid-not-evidence line', 'demonstrative aid, not evidence' in tx and 'original frame' in tx)
        check('M3a animation note', 'Legs and arms are animation' in tx)
        ev = pg.evaluate('window.__app.getState().model.events().length')
        check('normal run: 2 events and no error', ev == 2 and pg.evaluate('window.__app.getState().engineError') is None)

        # ---- M4 + M5 + M6 (planner)
        pg.click('text=Planner'); pg.wait_for_timeout(500)
        pg.evaluate('(()=>{const s=window.__app.getState();s.set({cams:s.cams.map((c,i)=>i===1?{...c,position:[5,c.position[1],5]}:c)})})()')
        pg.wait_for_timeout(900)
        tx = text()
        check('M4 plain sentence with camera label and code once', 'CAM 02 - far corner is outside the room (CAMERA_OUTSIDE_SHELL).' in tx and tx.count('CAMERA_OUTSIDE_SHELL') == 2, f'count={tx.count("CAMERA_OUTSIDE_SHELL")} (bar + planner)')
        check('M4 no raw code twice in one message', 'CAMERA_OUTSIDE_SHELL: CAMERA_OUTSIDE_SHELL' not in tx and 'cam2' not in tx)
        check('last valid result is a real one here', 'Showing the last valid result' in tx)
        S('f4-planner-error.png')
        # M5: CCTV view of the moved camera uses the last valid pose
        pg.keyboard.press('Escape')
        pg.evaluate('window.__app.getState().set({view:"cctv"})')
        pg.click('text=CAM 02'); pg.wait_for_timeout(2500)
        pos = pg.evaluate('(()=>{const c=window.__cam.position;return [c.x,c.y,c.z]})()')
        want = shell['cameras'][1]['position']
        check('M5 CCTV view uses the last valid camera pose', all(abs(a - b) < 0.02 for a, b in zip(pos, want)), f'{pos} vs {want}')
        # M6: coverage does not depend on the door pose (so the header may say so)
        pg.evaluate('window.__app.getState().set({cams:window.__app.getState().shell.cameras})'); pg.wait_for_timeout(800)
        cov = pg.evaluate('(()=>{const m=window.__app.getState().model;return [0,2000,5600,7900,9500,12000].map(t=>{const c=m.coverage(t);return [c.floor.visiblePct,c.hand.visiblePct,c.hand.mutualBlindAreaM2]})})()')
        check('M6 coverage identical at six door poses', all(c == cov[0] for c in cov), json.dumps(cov[0]))
        check('M6 header text', 'no effect on this grid today' in text())

        # ---- first load with a bad scenario and no earlier result: planner says no valid result
        serve(bad); load(); pg.click('text=Planner'); pg.wait_for_timeout(500)
        tx = text()
        check('B1 planner with failed run: no "last valid result"', 'Showing the last valid result' not in tx)
        check('console clean', not [l for l in logs if 'ERR' in l], str([l for l in logs if 'ERR' in l][:3]))
        b.close()
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
print('FAILED:' if fails else 'ALL PASS', fails)
sys.exit(1 if fails else 0)
