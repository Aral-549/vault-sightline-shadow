"""Screenshots and numbers for reports/app-wiring.md. Run after `npm run build`. Starts vite preview and closes it and the browser."""
import json, os, subprocess, time
from playwright.sync_api import sync_playwright

app = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(app, 'screenshots'); os.makedirs(out, exist_ok=True)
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
        pg.goto(URL)
        pg.wait_for_selector('canvas', timeout=60000); pg.wait_for_timeout(5000)
        S = lambda name: pg.screenshot(path=os.path.join(out, name))
        setT = lambda t, play=False: pg.evaluate(f'window.__app.getState().set({{time:{t}, playing:{str(play).lower()}}})')
        orbit = lambda az, tx, tz, dist=4.5, el=0.5: pg.evaluate(
            f'(()=>{{const o=window.__rig.orbit;o.target.set({tx},0.9,{tz});o.dist={dist};o.el={el};o.az={az};}})()')

        ev = pg.evaluate('window.__app.getState().model.events().map(e=>({subject:e.subjectId,type:e.type,startMs:e.startMs,endMs:e.endMs,occ:e.occluderId,cam:e.lastObservedCam,lastMs:e.lastObservedMs,pin:e.worldPin,open:e.openEnded}))')
        print('EVENTS', json.dumps(ev))
        print('ERR', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))

        # 1. CCTV: no shadow (locked view = the raw render)
        setT(2.0); pg.wait_for_timeout(500); S('w-cctv.png')
        # 2. peel: shadow fades in
        pg.mouse.click(640, 400, button='right'); pg.wait_for_timeout(700); S('w-peel-shadow.png')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(600)
        # 3. orbit, whole room with shadows, t = 2 s
        pg.keyboard.press('3'); pg.wait_for_timeout(2200)
        orbit(0.6, 1.33, 1.58, 7.5, 0.9); pg.wait_for_timeout(500); S('w-orbit-shadow.png')
        # 4. Subject A in the wardrobe gap (hands not observed)
        setT(9.5); pg.wait_for_timeout(1200)
        orbit(1.57, 1.15, 2.4, 4.0, 0.25); pg.wait_for_timeout(600); S('w-gap-hands.png')
        # 5. Subject B unobserved: pin, no body
        setT(22.5); pg.wait_for_timeout(1200)
        orbit(3.14, 1.9, 0.6, 5.0, 0.55); pg.wait_for_timeout(600); S('w-unobserved-pin.png')
        # 6. a moment when the body is shown (observed, no gap)
        setT(3.5); pg.wait_for_timeout(1200)
        orbit(3.14, 1.5, 1.2, 4.5, 0.3); pg.wait_for_timeout(600); S('w-observed.png')
        # 7. render=boxes
        pg.goto(URL + '&render=boxes'); pg.wait_for_selector('canvas'); pg.wait_for_timeout(4000)
        pg.keyboard.press('3'); pg.wait_for_timeout(2200); setT(2.0); orbit(0.6, 1.33, 1.58, 7.5, 0.9); pg.wait_for_timeout(500); S('w-render-boxes.png')
        pg.goto(URL); pg.wait_for_selector('canvas'); pg.wait_for_timeout(4000)
        # 8. planner: real mouse drag of CAM 02 and a slider change
        pg.keyboard.press('3'); pg.wait_for_timeout(2200)
        pg.click('text=Planner'); pg.wait_for_timeout(500)
        orbit(0.6, 1.33, 1.58, 7.5, 0.9); setT(2.0); pg.wait_for_timeout(800)
        before = pg.inner_text('.cov')
        S('w-planner-before.png')
        pos = pg.evaluate('''(()=>{const c=window.__app.getState().cams[1];const cam=window.__cam;const V=cam.position.constructor;
            const v=new V(c.position[0],c.position[1],c.position[2]).project(cam);return [(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight,c.position];})()''')
        x, y = pos[0], pos[1]
        print('CAM2 screen', x, y, 'world', pos[2])
        # drag target: a point inside the room (x 1.2, z 2.0 at mount height), projected to the screen
        tx, ty = pg.evaluate('''(()=>{const cam=window.__cam;const V=cam.position.constructor;const v=new V(1.2,2.6,2.0).project(cam);return [(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight];})()''')
        pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move((x + tx) / 2, (y + ty) / 2, steps=8); pg.mouse.move(tx, ty, steps=8); pg.mouse.up()
        pg.wait_for_timeout(1200)
        print('CAM2 after drag', pg.evaluate('JSON.stringify(window.__app.getState().cams[1].position)'))
        after = pg.inner_text('.cov')
        print('COV before', before.replace('\n', ' | '))
        print('COV after ', after.replace('\n', ' | '))
        S('w-planner-after.png')
        # outside the shell: engine error is shown, never clamped
        pg.evaluate('(()=>{const s=window.__app.getState();s.set({cams:s.cams.map((c,i)=>i===1?{...c,position:[5,c.position[1],5]}:c)})})()')
        pg.wait_for_timeout(900)
        print('ERR after outside', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))
        S('w-planner-error.png')
        print('logs', [l for l in logs if 'ERR' in l or 'rror' in l][:8])
        b.close()
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
