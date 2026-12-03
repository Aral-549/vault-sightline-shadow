# Independent check of numbers typed into the fix-3 golden tests. No engine code.
import math
fl = lambda x: math.floor(x + 0.5)
# CON-RUN 13a-d: 60 samples x period
for hz, want in ((30, 2000), (24, 2500), (15, 4000), (60, 1000)):
    assert abs(60 * 1000 / hz - want) < 1e-9, hz
# CON-GAP 51: 12 x 33.3333 = 400; times
assert [fl(k * 1000 / 30) for k in range(12)] == [0, 33, 67, 100, 133, 167, 200, 233, 267, 300, 333, 367]
assert abs(12 * 1000 / 30 - 400) < 1e-9 and 11 * 1000 / 30 < 400
# CON-COV 35, 38: half-up rounding of the area
assert math.floor(3 * 0.0625 * 100 + 0.5) / 100 == 0.19
assert math.floor(15 * 0.0625 * 100 + 0.5) / 100 == 0.94   # (16-1)*... total 15 -> 0.9375
# CON-PEEL 31: a = 19.25
a = math.radians(19.25); r = 4 * math.cos(math.radians(30))
print("peel31", round(4 + r * math.sin(a), 4), round(-r + r * math.cos(a), 4))
# CON-VIS 58: point (2,0.6,1.0) inside b (cab) and a
assert 1.5 < 2 < 2.5 and 1.8 < 2 < 2.2 and 0 < .6 < 1.0 and .8 < 1.0 < 1.2
# CON-VIS 55/56 distances
assert abs((20.5 - 0.5) - 20.0) < 1e-12 and abs((20.6 - 0.5) - 20.1) < 1e-12
# CON-GAP 38: pin = seen left hand only; 39: mean of both
assert ((1.9 + 2.1) / 2, (1 + 1) / 2, 2) == (2.0, 1.0, 2)
print("ok")
