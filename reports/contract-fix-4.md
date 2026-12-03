# Contract fix 4

Response to `reports/adversarial-2.md` (M7, M8, M9). Numbers by hand, not from the engine. Engine and app not read or edited.

## Changed
- `contracts/peel-state-machine.md`: new CON-PEEL #41 (null or undefined state throws `PEEL_CONFIG_INVALID`, never `TypeError`).
- `contracts/run-scenario.md`: new CON-RUN #13g (hz 30 run of 13a: `endMs` and `durationMs` finite, within 1e-9 of 2000).
- `contracts/CHANGELOG.md`: "Fix 4" section.
- `tests/golden/peel-state-machine.test.ts`, `run-scenario.test.ts`: tests appended (2 for #41, 1 for #13g). No existing test touched.
- `BUGLOG.md`: 19 entries set to fixed (evidence: adversarial-2 section 2). New open entries B1 (app check, no golden case), M7, M8.
- Status boxes: "Golden tests exist" ticked in all 8 contracts. "Implementation matches" ticked in camera, coverage, gap, observed, scale, visibility. Left unticked in peel and run until the engine passes #41 and #13g. "Reviewed by a human" untouched.

## Test result (`npm run test:golden`)
312 passed, 2 failed (314). The 2 failures are the new CON-PEEL #41 tests (null and undefined): the engine throws a bare TypeError. Expected until the engine fix.
CON-RUN #13g passes already. Note: 1e-9 is tighter than 0.001 but still allows noise near 2e-13 such as 2000.0000000000002, so #13g cannot catch that noise. Tell me if you want exact equality instead.

~~~
     37| }
     38| 
 G�� tests/golden/peel-state-machine.test.ts:315:5

GĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻGĻ[2/2]GĻ

 Test Files  1 failed | 7 passed (8)
      Tests  2 failed | 312 passed (314)
   Start at  21:42:32
   Duration  784ms (transform 481ms, setup 0ms, collect 1.46s, tests 140ms, environment 1ms, prepare 1.60s)


~~~

Not checked: engine fix; B1 app check not run.
