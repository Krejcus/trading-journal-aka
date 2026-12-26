# Vykreslí snímky podle motion.json + brows.npy. Použití: film.py velikost vzorky res vlákna snímek[,snímek]...
import sys,os,json,time,numpy as np,bpy
import head as H
from scipy.ndimage import gaussian_filter1d as g1
M=json.load(open('motion.json')); T={k:np.array(v) for k,v in M['t'].items()}; Z=M['zero']; B=np.load('brows.npy')
def fill(v): i=np.where(~np.isnan(v))[0]; return np.interp(np.arange(len(v)),i,v[i])
B=np.array([g1(fill(np.clip(B[:,k],-.2,.40)),.7) for k in range(8)]).T; Bz=np.median(B[1000:1040],0)
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def pose(i):
    d={k:T[k][i]-Z[k] for k in T}; p=H.Pose(); b=B[i]; turn=ss(.35,.55,abs(d['yaw']))
    li,lo,ri,ro=b[1],b[0],b[4],b[5]; li,lo=li+(ri-li)*turn,lo+(ro-lo)*turn
    k=.97; p.bLi,p.bLo,p.bRi,p.bRo=[max(.075,v*k) for v in (li,lo,ri,ro)]
    p.blL=float(ss(.18,.52,T['blL'][i])); p.blR=float(ss(.18,.52,T['blR'][i]))
    p.tL=float(np.clip(b[2]+(b[6]-b[2])*turn,.05,.14)) if p.blL<.3 else .115; p.uL=float(np.clip(b[3],-.13,-.045)) if p.blL<.3 else -.10; p.tR=float(np.clip(b[6],.05,.14)) if p.blR<.3 else .115; p.uR=float(np.clip(b[7],-.13,-.045)) if p.blR<.3 else -.10
    p.look=(float(np.clip(d['gx']*(.5+.5*turn),-1,1)),float(np.clip(d['gy']*.6,-.8,.8)))
    base=.020; g=1.05; p.cLx=-.185+d['cLx']*g; p.cRx=.185+d['cRx']*g; p.cLy=base+d['cLy']-d['mt']*0; p.cRy=base+d['cRy']; sad=float(ss(.02,.05,d['mt']-(d['cLy']+d['cRy'])/2)*(1-ss(.05,.2,d['smile']))*(1-ss(.06,.10,d['mt']-d['mb']))); gap=float(max(0,d['mt']-d['mb']-.022-.04*sad)*1.05); p.mt=float(.004+d['mt']); p.mb=p.mt-.012-gap; p.jaw=float(max(0,-d['jaw']-.02)*.6*min(1,gap/.08)); c=(p.cLy+p.cRy)/2-p.mt; p.cLy+=-.058*sad; p.cRy+=-.058*sad; p.mt+=.012*sad; p.mb+=.012*sad; p.smile=float(np.clip(d['smile'],0,1))
    if p.cRx-p.cLx<.16: m=(p.cLx+p.cRx)/2; p.cLx,p.cRx=m-.08,m+.08
    p.yaw=float(d['yaw']*1.0); p.pitch=float(d['pitch']*.62); p.roll=float(-d['roll']); p.dx=float(np.clip(d['tx']/161*.5,-.10,.10)); p.dy=float(np.clip(-d['ty']/161*.5,-.06,.08)); return p
if __name__=='__main__':
    size,smp,res,th=int(sys.argv[1]),int(sys.argv[2]),float(sys.argv[3]),int(sys.argv[4]); ids=[int(x) for x in sys.argv[5].split(',')]; out=sys.argv[6]; os.makedirs(out,exist_ok=True); H.RES=res; made=False
    for i in ids:
        f=f'{out}/{i:04d}.png'
        if os.path.exists(f): continue
        t=time.time()
        if not made: bpy.ops.wm.read_factory_settings(use_empty=True); made=True
        for o in [o for o in bpy.data.objects if o.type=='MESH' and o.name not in('vlasy','sestrih')]: bpy.data.meshes.remove(o.data)
        for m in [m for m in bpy.data.materials if not m.users]: bpy.data.materials.remove(m)
        sc=bpy.context.scene; sc.render.threads_mode='FIXED'; sc.render.threads=th; p=pose(i); H.JAW=p.jaw; H.build(p); a=time.time(); H.studio(p,size,smp,f); print(i,'tvar',round(a-t,1),'celkem',round(time.time()-t,1),flush=True)
