"""Throwaway adversarial app probe (reports/probes only). Needs `npm run build` in app/. Starts vite preview, closes browser + server."""
import json, os, subprocess, time, copy
from playwright.sync_api import sync_playwright

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(os.path.dirname(here))
app = os.path.join(root, 'app')
scen = json.load(open(os.path.join(root, 'data', 'scenario', 'scenario.json'), encoding='utf-8'))
shell = json.load(open(os.path.join(root, 'data', 'scene', 'room-shell.json'), encoding='utf-8'))
srv = subprocess.Popen('npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort', cwd=app, shell=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
BASE = 'http://127.0.0.1:4173/'
out = []
def log(*a):
    s = ' '.join(str(x) for x in a); out.append(s); print(s, flush=True)

def resample30(sc):
    n = copy.deepcopy(sc); n['hz'] = 30
    def lerp(a, b, u):
        if isinstance(a, (int, float)) and isinstance(b, (int, float)): return a + (b - a) * u
        if isinstance(a, list) and isinstance(b, list) and len(a) == len(b): return [lerp(x, y, u) for x, y in zip(a, b)]
        return a
    for s in n['subjects']:
        fr = s['frames']; new = []
        for i in range(len(fr) - 1):
            for k in range(3):
                u = k / 3
                f = {key: (lerp(fr[i][key], fr[i + 1][key], u) if key != 't' else fr[i]['t'] + 0.1 * u) for key in fr[i]}
                new.append(f)
        new.append(fr[-1]); s['frames'] = new
    return n

try:
    time.sleep(8)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        def newpage(reduced=False):
            ctx = b.new_context(viewport={'width': 1280, 'height': 720}, reduced_motion='reduce' if reduced else 'no-preference')
            pg = ctx.new_page(); logs = []
            pg.on('console', lambda m: logs.append(m.type + ': ' + m.text)); pg.on('pageerror', lambda e: logs.append('PAGEERROR ' + str(e)))
            reqs = []
            pg.on('request', lambda r: reqs.append(r.url))
            return ctx, pg, logs, reqs
        def load(pg, q='?quality=low'):
            pg.goto(BASE + q); pg.wait_for_selector('canvas', timeout=60000); pg.wait_for_function('window.__app && window.__app.getState().model', timeout=60000); pg.wait_for_timeout(2500)
        setT = lambda pg, t: pg.evaluate(f'window.__app.getState().set({{time:{t}, playing:false}})')

        # ---- 1. flags, offline requests, reduced motion
        for name, q, red in [('points', '?render=points', False), ('boxes', '?render=boxes&quality=low', False), ('low', '?quality=low', False), ('reduced', '?quality=low', True), ('hq-default', '', False)]:
            ctx, pg, logs, reqs = newpage(red)
            try:
                load(pg, q)
                ev = pg.evaluate('window.__app.getState().model.events().length')
                ext = [r for r in reqs if not r.startswith(BASE) and not r.startswith('data:') and not r.startswith('blob:')]
                errs = [l for l in logs if l.startswith(('error', 'PAGEERROR'))]
                log(f'FLAG {name}: events={ev} external_requests={ext} errors={errs[:4]}')
            except Exception as e:
                log(f'FLAG {name}: FAILED {e}')
            ctx.close()

        # ---- 2. honesty sweep on the real data (state machine vs engine frames) + dummy visibility
        ctx, pg, logs, reqs = newpage(); load(pg)
        res = pg.evaluate('''() => {
          const m = window.__app.getState().model; const dt = m.dtMs; const bad = []; let seenN = 0, unseenN = 0, pinN = 0, nonSeenWithBody = 0;
          for (const s of m.run.subjects) {
            const fr = m.frames.get(s.id);
            for (let t = 0; t <= 30.0001; t += 0.05) {
              const st = m.subjectState(s.id, t); const ms = t * 1000;
              let lo = -1; for (let i = 0; i < fr.length; i++) if (fr[i].tMs <= ms + 1e-6) lo = i;
              if (st.kind === 'seen') {
                seenN++;
                const cur = fr[lo]; const nx = fr[lo + 1] && Math.abs(fr[lo + 1].tMs - cur.tMs - dt) < 1 ? fr[lo + 1] : null;
                if (!cur || !cur.observed || (nx && !nx.observed)) bad.push([s.id, t, 'seen but sample unobserved']);
                for (const k of [0, 1]) if (st.handsSeen[k] && !(cur.handsSeen[k] && (!nx || nx.handsSeen[k]))) bad.push([s.id, t, 'hand ' + k + ' drawn but unseen']);
                if (st.head && !(cur.head && (!nx || nx.head))) bad.push([s.id, t, 'head drawn but unseen']);
                if (st.torso && !(cur.torso && (!nx || nx.torso))) bad.push([s.id, t, 'torso drawn but unseen']);
              } else if (st.kind === 'unseen') {
                unseenN++;
                if (st.pin) {
                  pinN++;
                  // pin must equal floorPos or engine pin of an OBSERVED earlier frame, never a frame that is unobserved
                  const ok = fr.some((f) => f.observed && f.tMs <= ms && f.floorPos[0] === st.pin[0] && f.floorPos[2] === st.pin[2]) || fr.some((f) => f.pin && f.pin[0] === st.pin[0] && f.pin[2] === st.pin[2]);
                  if (!ok) bad.push([s.id, t, 'pin not at an observed position', st.pin]);
                }
              }
            }
          }
          // gap pins: each BLIND_SPOT_GAP worldPin must be a seen-hands mean of an observed frame <= startMs (check against run)
          const gaps = m.events().filter((e) => e.worldPin).map((e) => ({ s: e.subjectId, type: e.type, pin: e.worldPin, lastMs: e.lastObservedMs, start: e.startMs, end: e.endMs, occ: e.occluderId }));
          return { seenN, unseenN, pinN, bad: bad.slice(0, 20), nbad: bad.length, gaps };
        }''')
        log('SWEEP', json.dumps(res))
        for t, label in [(3.5, 'observed A'), (9.5, 'A gap'), (22.5, 'B unobserved'), (24.7, 'B unobserved end'), (24.9, 'B after'), (0.0, 'start'), (29.95, 'end'), (30, 'end2')]:
            pg.evaluate('delete window.__dummy'); setT(pg, t); pg.wait_for_timeout(900)
            d = pg.evaluate('!!window.__dummy')
            sA = pg.evaluate(f'(()=>{{const m=window.__app.getState().model;return m.run.subjects.map(s=>s.id+":"+m.subjectState(s.id,{t}).kind).join(",")}})()')
            chips = pg.evaluate("[...document.querySelectorAll('.chip')].map(c=>c.textContent).join(' | ')")
            log(f'T {t} ({label}): some body drawn={d}; engine={sA}; chips={chips}')
        log('TEXT legend:', pg.evaluate("document.querySelector('.legend').innerText.replace(/\\n/g,' / ')"))
        log('TEXT body keywords:', pg.evaluate("(()=>{const t=document.body.innerText.toLowerCase();return ['face','skin','hair','gait','mode 3','mode 4','dori','honesty score','footage','guess','ceiling','proxies','evidence','original frame','camera name'].map(k=>k+'='+t.includes(k)).join(', ')})()"))
        log('CONSOLE', [l for l in logs if l.startswith(('error', 'PAGEERROR', 'warning'))][:6])

        # ---- 3. planner: camera outside the room, scrub, error banners
        pg.evaluate("window.__app.getState().set({plannerOpen:true})"); pg.wait_for_timeout(500)
        before = pg.evaluate('JSON.stringify(window.__app.getState().model.events().map(e=>e.startMs))')
        pg.evaluate("window.__app.getState().set({cams: window.__app.getState().cams.map(c=>c.id==='cam2'?{...c,position:[5,2.6,5]}:c)})"); pg.wait_for_timeout(1500)
        log('PLANNER outside:', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'), 'events kept:', before == pg.evaluate('JSON.stringify(window.__app.getState().model.events().map(e=>e.startMs))'))
        log('PLANNER panel text:', pg.evaluate("document.querySelector('.planner').innerText.replace(/\\n/g,' / ').slice(0,500)"))
        # camera at ceiling top exactly / inside furniture / pitch +10 / NaN position
        for label, pos in [('inside bed?', [1.5, 0.5, 1.5]), ('y above shell', [2.55, 9, 3.05]), ('NaN pos', [None, 2.6, 3.0])]:
            js = json.dumps(pos)
            pg.evaluate(f"window.__app.getState().set({{cams: window.__app.getState().cams.map(c=>c.id==='cam2'?{{...c,position:{js}.map(v=>v===null?NaN:v)}}:c)}})"); pg.wait_for_timeout(1200)
            log('PLANNER', label, pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))
        pg.evaluate("window.__app.getState().set({cams: window.__app.getState().shell.cameras})"); pg.wait_for_timeout(1200)
        log('PLANNER reset:', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))
        ctx.close()

        # ---- 4. SCALE_MISMATCH: scenario factor 1.2 -> what does the UI say?
        ctx, pg, logs, reqs = newpage()
        bad = copy.deepcopy(scen); bad['scaleRef']['factorApplied'] = 1.2
        pg.route('**/scenario.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(bad)))
        pg.goto(BASE + '?quality=low'); pg.wait_for_selector('canvas'); pg.wait_for_function('window.__app && window.__app.getState().model', timeout=60000); pg.wait_for_timeout(2500)
        log('SCALE_MISMATCH engineError:', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))
        log('SCALE_MISMATCH errbar:', pg.evaluate("(document.querySelector('.errbar')||{}).innerText"))
        log('SCALE_MISMATCH event list:', pg.evaluate("(document.querySelector('.events')||{}).innerText"))
        log('SCALE_MISMATCH chips:', pg.evaluate("[...document.querySelectorAll('.chip')].map(c=>c.textContent).join(' | ')"))
        log('SCALE_MISMATCH legend scale text:', pg.evaluate("document.querySelector('.legend').innerText.match(/Scale[^.]*\\./)[0]"))
        ctx.close()

        # ---- 4b. scene basis MEASURED: does the UI still say GUESS?
        ctx, pg, logs, reqs = newpage()
        sh2 = copy.deepcopy(shell); sh2['pointsTransform']['scaleRef']['basis'] = 'MEASURED'; sh2['pointsTransform'].pop('scaleUncertainty', None)
        sc2 = copy.deepcopy(scen); sc2['scaleRef']['basis'] = 'MEASURED'
        pg.route('**/room-shell.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(sh2)))
        pg.route('**/scenario.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(sc2)))
        pg.goto(BASE + '?quality=low'); pg.wait_for_selector('canvas'); pg.wait_for_function('window.__app && window.__app.getState().model', timeout=60000); pg.wait_for_timeout(2000)
        log('MEASURED basis legend:', pg.evaluate("document.querySelector('.legend').innerText.match(/Scale[^.]*\\./)[0]"), '| error:', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))
        ctx.close()

        # ---- 5. 30 Hz copy
        ctx, pg, logs, reqs = newpage()
        s30 = resample30(scen)
        pg.route('**/scenario.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(s30)))
        pg.goto(BASE + '?quality=low'); pg.wait_for_selector('canvas'); pg.wait_for_function('window.__app && window.__app.getState().model', timeout=60000); pg.wait_for_timeout(3000)
        log('HZ30 error:', pg.evaluate('JSON.stringify(window.__app.getState().engineError)'))
        log('HZ30 events:', pg.evaluate('JSON.stringify(window.__app.getState().model.events().map(e=>[e.subjectId,e.type,e.startMs,e.endMs]))'))
        log('HZ30 spans:', pg.evaluate('JSON.stringify(window.__app.getState().model.run.subjects.map(s=>[s.id,s.spans.length,s.spans.map(x=>x.frames.length)]))'))
        for t in (3.5, 9.5, 22.5):
            pg.evaluate('delete window.__dummy'); setT(pg, t); pg.wait_for_timeout(900)
            log(f'HZ30 t={t}: body drawn={pg.evaluate("!!window.__dummy")} chips=', pg.evaluate("[...document.querySelectorAll('.chip')].map(c=>c.textContent).join(' | ')"))
        log('HZ30 console:', [l for l in logs if l.startswith(('error', 'PAGEERROR'))][:4])
        ctx.close()
        b.close()
finally:
    subprocess.run('taskkill /F /T /PID %d' % srv.pid, shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    open(os.path.join(here, 'app2.out.txt'), 'w', encoding='utf-8').write('\n'.join(out))
