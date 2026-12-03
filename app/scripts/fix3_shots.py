"""Screenshots and checks for reports/app-fix-3.md. Run after `npm run build`. Closes the preview server and the browser."""
import json, os, subprocess, time
from playwright.sync_api import sync_playwright

app = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
root = os.path.dirname(app)
out = os.path.join(app, 'screenshots'); os.makedirs(out, exist_ok=True)
scen = json.load(open(os.path.join(root, 'data', 'scenario', 'scenario.json'), encoding='utf-8'))
srv = subprocess.Popen('npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort', cwd=app, shell=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
URL = 'http://127.0.0.1:4173/?quality=low'
try:
    time.sleep(8)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': 1280, 'height': 720})
        logs = []
        pg.on('console', lambda m: logs.append(m.text)); pg.on('pageerror', lambda e: logs.append('ERR ' + str(e)))
        S = lambda name: pg.screenshot(path=os.path.join(out, name))
        setT = lambda t: pg.evaluate(f'window.__app.getState().set({{time:{t}, playing:false}})')
        orbit = lambda az, tx, tz, dist=4.5, el=0.5: pg.evaluate(
            f'(()=>{{const o=window.__rig.orbit;o.target.set({tx},0.9,{tz});o.dist={dist};o.el={el};o.az={az};}})()')
        def load(url=URL):
            pg.goto(url); pg.wait_for_selector('canvas', timeout=60000); pg.wait_for_timeout(4500)
            pg.keyboard.press('3'); pg.wait_for_timeout(2200)

        # --- real data
        load()
        print('EVENTS', json.dumps(pg.evaluate('window.__app.getState().model.events().map(e=>({s:e.subjectId,type:e.type,startMs:e.startMs,endMs:e.endMs,occ:e.occluderId,cam:e.lastObservedCam,lastMs:e.lastObservedMs,pin:e.worldPin}))')))
        print('OUTSIDE', pg.evaluate('JSON.stringify(window.__app.getState().model.run.subjects.map(s=>({id:s.id,out:s.outsideRoom})))'))
        print('FLAGS', pg.evaluate('''JSON.stringify((()=>{const m=window.__app.getState().model;const r={};
            for(const [id,fr] of m.frames){r[id]={frames:fr.length,handsDiffer:fr.filter(f=>f.handsSeen[0]!==f.handsSeen[1]).length,
              headUnseen:fr.filter(f=>!f.head).length,torsoUnseen:fr.filter(f=>!f.torso).length,leftUnseen:fr.filter(f=>!f.handsSeen[0]).length,rightUnseen:fr.filter(f=>!f.handsSeen[1]).length}}
            return r})())'''))
        orbit(0.6, 1.33, 1.58, 7.5, 0.9); setT(2.0); pg.wait_for_timeout(600); S('f3-orbit-shadow.png')
        setT(9.5); pg.wait_for_timeout(1200); orbit(1.57, 1.15, 2.4, 4.0, 0.25); pg.wait_for_timeout(600); S('f3-gap-hands.png')
        setT(3.5); pg.wait_for_timeout(1200); orbit(3.14, 1.5, 1.2, 4.5, 0.3); pg.wait_for_timeout(600); S('f3-observed.png')
        setT(22.5); pg.wait_for_timeout(1200); orbit(3.14, 1.9, 0.6, 5.0, 0.55); pg.wait_for_timeout(600); S('f3-unobserved-pin.png')

        # --- synthetic (the scenario file is NOT edited): Subject A leaves the shell for t 3.0..4.5 s
        mod = json.loads(json.dumps(scen))
        for f in mod['subjects'][0]['frames']:
            if 3.0 <= f['t'] <= 4.5: f['floorPos'] = [-1.0, 0.0, f['floorPos'][2]]
        pg.route('**/scenario.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(mod)))
        load()
        print('OUTSIDE (synthetic)', pg.evaluate('JSON.stringify(window.__app.getState().model.run.subjects.map(s=>({id:s.id,out:s.outsideRoom})))'))
        setT(3.8); pg.wait_for_timeout(1000); orbit(0.6, 1.33, 1.58, 7.5, 0.9); pg.wait_for_timeout(500); S('f3-outside-room.png')
        # --- synthetic: duplicate subject id -> engine error code in the red bar
        bad = json.loads(json.dumps(scen)); bad['subjects'][1]['id'] = bad['subjects'][0]['id']
        pg.unroute('**/scenario.json')
        pg.route('**/scenario.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(bad)))
        load(); pg.wait_for_timeout(500)
        print('ERR (dup id)', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))
        S('f3-error-bar.png')
        pg.unroute('**/scenario.json')

        # --- render flag
        load(URL + '&render=points'); orbit(0.6, 1.33, 1.58, 7.5, 0.9); setT(2.0); pg.wait_for_timeout(600); S('f3-render-points.png')
        load(URL + '&render=boxes'); orbit(0.6, 1.33, 1.58, 7.5, 0.9); setT(2.0); pg.wait_for_timeout(600); S('f3-render-boxes.png')
        print('logs', [l for l in logs if 'ERR' in l][:6])
        b.close()
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
