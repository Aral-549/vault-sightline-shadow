# Independent derivation for contract-fix-3 numbers. No engine code used.
import math
fl=lambda x: math.floor(x+0.5)
print("== F1 steps")
for hz in (30,24,15,60,10):
    p=1000/hz
    ts=[fl((k/hz)*1000) for k in range(60)]
    steps=sorted(set(b-a for a,b in zip(ts,ts[1:])))
    print(hz,"period",round(p,4),"steps",steps,"allOK",all(abs(s-p)<1 for s in steps),"last",ts[-1],"dur60",60*p, "dur12",12*p,"dur11",11*p)
print([fl((k/30)*1000) for k in range(12)])
# segment vs box, shrunk by eps (strict interior)
def hit(a,b,mn,mx,eps=1e-9):
    lo=[m+eps for m in mn]; hi=[m-eps for m in mx]
    t0,t1=0.0,1.0
    for i in range(3):
        d=b[i]-a[i]
        if abs(d)<1e-15:
            if a[i]<=lo[i] or a[i]>=hi[i]: return None
        else:
            u0=(lo[i]-a[i])/d; u1=(hi[i]-a[i])/d
            if u0>u1:u0,u1=u1,u0
            t0=max(t0,u0); t1=min(t1,u1)
            if t0>=t1: return None
    return t0
cab=((1.5,0,0.9),(2.5,1.2,1.1))
print("== F5")
for dx,pdx in ((5e-10,4e-10),(5e-9,4e-9)):
    a=(2.5-dx,2,0); b=(2.5-pdx,0.5,2)
    print(dx, hit(a,b,*cab))
print("== RUN14 hands")
a=(2,2,0)
for h in ((1.9,1.0,2),(2.1,0.5,2),(1.9,0.5,2),(2.1,1.0,2)):
    print(h, hit(a,h,*cab))
print("== PEEL #31")
c,s=math.cos(math.radians(19.25)),math.sin(math.radians(19.25))
print(4+3.4641016151*s, -3.4641016151+3.4641016151*c)
e=1-(1-0.5)**3; print("a",22*e)
c,s=math.cos(math.radians(22)),math.sin(math.radians(22))
print("end",4+3.4641016151*s,-3.4641016151+3.4641016151*c)
print("== VIS pos interp", 2+ (3-2)*1000/4000, 100*1000/4000)
print("== maxRange", 20.5-0.5, 20.6-0.5)
