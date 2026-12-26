# Devět situací: pohyb hlavy, obočí, očí a pusy vychází z nahrávky, ruce jsou navržené zvlášť.
# anim.py velikost vzorky res vlákna situace:snímek,... složka
import sys,os,json,math,numpy as np
from scipy.ndimage import gaussian_filter1d as g1
M=json.load(open('motion.json')); T={k:np.array(v) for k,v in M['t'].items()}; Z=M['zero']; B=np.load('brows.npy')
def fill(v): i=np.where(~np.isnan(v))[0]; return np.interp(np.arange(len(v)),i,v[i])
B=np.array([g1(fill(np.clip(B[:,k],-.2,.40)),1.2) for k in range(8)]).T
T={k:(v if k.startswith('bl') else g1(v,1.0)) for k,v in T.items()}
# od, do, ruka, délka nástupu ruky, mrknutí
CLIPS={'calm':(996,1046,None,0,(24,)),'talk':(256,342,None,0,()),'think':(413,458,'think',12,(30,)),'point':(666,691,'point',12,()),'remind':(12,64,'wave',12,()),'warn':(539,600,'stop',12,(38,)),'doubt':(858,890,None,0,(16,)),'praise':(822,846,'thumb',12,()),'comfort':(497,528,None,0,(18,))}
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return float(t*t*(3-2*t))
def back(t): t=min(1,max(0,t)); c=1.5; return 1+(c+1)*(t-1)**3+c*(t-1)**2
def count(n): a,b,h,k,_=CLIPS[n]; return b-a+1+k
# Pohledy za kurzorem: sloupce zleva doprava, řádky shora dolů. Mrknutí je jen u každého druhého směru.
GX,GY=25,13
def gaze(p,x,y):
    p.yaw=.50*x; p.pitch=-.27*y; p.roll=.05*x*y; p.dx=.05*x; p.dy=.03*y; p.look=(.62*x,.55*y); up=.030*max(0,y)-.012*max(0,-y)
    p.bLi+=up; p.bRi+=up; p.bLo+=up; p.bRo+=up; return p
def pose(n,f,Pose):
    if n in('look','blink'):
        p=pose('calm',5,Pose); w,h,q=(GX,GY,f) if n=='look' else ((GX+1)//2,(GY+1)//2,f//2); p.blL=p.blR=0. if n=='look' else (.55 if f%2==0 else 1.)
        return gaze(p,q%w/(w-1)*2-1,1-q//w/(h-1)*2)
    if n=='draw':
        p=pose('calm',5,Pose); e=back(f/12) if f<12 else 1.; k=ss(0,12,f); s=max(0,f-12)/30; w=2*math.pi*s
        x=.070*math.sin(w*1.15); y=.050*math.sin(w*2.3+.6); gaze(p,-.62*k+.10*x/.070*k,-.45*k); p.look=(-.50*k+1.2*x*k,-.62*k); p.roll+=.05*k+.015*math.sin(w*.6)
        p.hand='draw'; p.hs=1.30; p.hx=-.29+x; p.hy=-.74-(1-e)*1.35+y; p.hz=.78; p.hr=(0,.05,.10+.10*math.sin(w*1.15+.8)); p.blL=p.blR=[0,.45,1,1,.55,.2,0][f-40] if 40<=f<47 else 0.; return p
    a,b0,hand,lead,blinks=CLIPS[n]; i=min(b0,a+max(0,f-lead)) if lead else a+f; p=Pose(); d={k:T[k][i]-Z[k] for k in T}; b=B[i]; turn=ss(.35,.55,abs(d['yaw']))
    li,lo,ri,ro=b[1],b[0],b[4],b[5]; li,lo=li+(ri-li)*turn,lo+(ro-lo)*turn
    p.bLi,p.bRi=[float(np.clip(.255+(v-.273)*.95,.120,.345)) for v in (li,ri)]; p.bLo,p.bRo=[float(np.clip(.235+(v-.270)*.80,.130,.315)) for v in (lo,ro)]
    p.blL=ss(.18,.50,T['blL'][i]); p.blR=ss(.18,.50,T['blR'][i])
    tl=b[2]+(b[6]-b[2])*turn; ul=b[3]
    if p.blL<.3 and n!='praise': p.tL=float(np.clip(tl*1.13,.085,.158)); p.uL=float(np.clip(ul*1.05,-.135,-.07))
    if p.blR<.3: p.tR=float(np.clip(b[6]*1.13,.085,.158)); p.uR=float(np.clip(b[7]*1.05,-.135,-.07))
    if n in('calm','talk','remind','think','comfort'): m=(p.tL+p.tR)/2; p.tL=p.tR=m; m=(p.uL+p.uR)/2; p.uL=p.uR=m
    p.look=(float(np.clip(d['gx']*(.45+.55*turn),-1,1)),float(np.clip(d['gy']*.45,-.7,.7)))
    sm=float(np.clip(d['smile'],0,1)); gap=max(0,d['mt']-d['mb']-.022); k=.80; c=(d['cLy']+d['cRy'])/2-d['mt']; tilt=(d['cRy']-d['cLy'])/2*.75
    w0,up=.135,.022
    if n=='warn': sm*=.12; gap=min(.055,gap*.40); c=-.030; tilt*=.3; w0=.115; d['cLx']*=.2; d['cRx']*=.2
    if n=='comfort': gap=0; c=min(c,-.022); w0=.12
    if n=='doubt': gap=0; tilt=.016; c=-.012; w0=.115
    if n in('warn','comfort','doubt'): up=.0
    p.cLx=float(-w0+d['cLx']*k); p.cRx=float(w0+d['cRx']*k)
    if p.cRx-p.cLx<.15: m=(p.cLx+p.cRx)/2; p.cLx,p.cRx=m-.075,m+.075
    p.mt=float(-.004+np.clip(d['mt'],-.05,.03)*.7); lift=up+sm*.016+np.clip(c,-.06,.04)*k; p.cLy=float(p.mt+lift-tilt); p.cRy=float(p.mt+lift+tilt); p.mb=p.mt-.010-gap*.66; p.smile=.3*(up>0)+.7*sm; p.jaw=float(np.clip(gap*.34,0,.085))
    p.yaw=float(d['yaw']*(.9 if turn>0 else 1.2)); p.pitch=float(d['pitch']*.55); p.roll=float(-d['roll']*1.25); p.dx=float(np.clip(d['tx']/161*.45,-.07,.07)); p.dy=float(np.clip(-d['ty']/161*.45,-.05,.06))
    if n=='think': p.look=(-.45+.1*math.sin(f/14),.62); p.yaw-=.10; p.roll-=.05; p.bRi+=.03; p.bRo+=.03
    if n=='doubt': p.bLi=.215;p.bLo=.215;p.bRi=.315;p.bRo=.305; p.roll+=.07+.015*math.sin(f/6); p.tL*=.86
    if n=='comfort': p.bLi+=.045;p.bRi+=.045;p.bLo-=.035;p.bRo-=.035; p.roll-=.07
    if n=='praise': p.blR=0.; p.roll+=.05; p.bRi=max(p.bRi,.27); p.bRo=max(p.bRo,.255); p.bLi=max(p.bLi,.215); p.bLo=max(p.bLo,.215); p.blL=ss(6,10,f)*(1-ss(22,26,f)); p.tR=.142; p.uR=-.10
    for q in blinks:
        v=[0,.45,1,1,.55,.2,0][f-q] if 0<=f-q<7 else 0; p.blL=max(p.blL,v); p.blR=max(p.blR,v)
    if hand:
        e=back(f/lead) if f<lead else 1.; s=max(0,f-lead)/30; p.hand=hand; rise=(1-e)*1.35
        if hand=='wave': q=math.sin(2*math.pi*1.9*s)*min(1,s*4); p.hs=1.35;p.hx=.69+.04*q;p.hy=-.50-rise;p.hz=.70;p.hr=(0,-.10,.25*q+.04)
        if hand=='stop': q=math.sin(2*math.pi*1.0*s); p.hs=1.35+.05*q;p.hx=.70;p.hy=-.62-rise+.012*q;p.hz=.78+.05*q;p.hr=(-.06,.12,.05+.03*q)
        if hand=='thumb': q=math.sin(2*math.pi*1.4*s)*math.exp(-s*1.2); p.hs=1.35;p.hx=.66;p.hy=-.60-rise+.05*q;p.hz=.75;p.hr=(-.10*q,0,.08*q)
        if hand=='point': q=math.sin(2*math.pi*1.5*s); p.hs=1.35;p.hx=-.50-.045*q;p.hy=-.82-rise;p.hz=.72;p.hr=(0,.10,.12)
        if hand=='think': q=math.sin(2*math.pi*.8*s); p.hs=1.12;p.hx=.27;p.hy=-.755-rise+.012*q;p.hz=.70;p.hr=(0,0,1.05+.04*q)
    return p
if __name__=='__main__':
    import bpy,time,memo as H
    size,smp,H.RES,th=int(sys.argv[1]),int(sys.argv[2]),float(sys.argv[3]),int(sys.argv[4]); out=sys.argv[6]; os.makedirs(out,exist_ok=True); bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; sc.render.threads_mode='FIXED'; sc.render.threads=th
    for x in sys.argv[5].split(','):
        n,f=x.split(':'); g=f'{out}/{n}-{int(f):03d}.png'
        if os.path.exists(g): continue
        t=time.time(); p=pose(n,int(f),H.Pose); H.clear(); H.build(p); H.studio(p,size,smp,g,2.45,.10,-.065); print(x,round(time.time()-t,1),flush=True)
