# Obočí a otevření očí přímo z barev snímku (přesnější než body).
import numpy as np, pickle, json
from PIL import Image
from scipy import ndimage as N
from multiprocessing import Pool
R=pickle.load(open('track.pkl','rb')); U=161.
def side(h,p,a,b,roll):
    c=p[[a,b],:2].mean(0); Y,X=np.mgrid[0:410,0:410]; dx=X-c[0]; dy=c[1]-Y; cs,sn=np.cos(roll),np.sin(roll); u=(dx*cs-dy*sn); v=(dx*sn+dy*cs)
    H,S,V=h[...,0],h[...,1],h[...,2]; m=(V>48)&(V<112)&(S>80)&(S<136)&(H<21)&(np.abs(u)<52)&(v>4)&(v<86); m=N.binary_opening(m,iterations=2); lab,n=N.label(m); o=[np.nan]*4
    best=0
    for k in range(1,n+1):
        q=lab==k; w=np.ptp(u[q]); s=q.sum()
        if s>best and s>110 and w<78 and w>18 and np.ptp(v[q])<40: best=s; A=np.polyfit(u[q],v[q],1); lo,hi=np.percentile(u[q],[4,96]); o[:2]=[np.polyval(A,lo)/U,np.polyval(A,hi)/U]
    dark=(V<60)|((S<48)&(V>150))|((S>132)&(V<125)); e=dark&(np.abs(u)<14)&(np.abs(v)<34); lab,n=N.label(e); 
    if n: j=np.argmax(N.sum(e,lab,range(1,n+1)))+1; q=lab==j; o[2]=v[q].max()/U; o[3]=v[q].min()/U
    return o
def one(i):
    if i not in R: return i,[np.nan]*8
    p=R[i][0]; h=np.asarray(Image.open(f'snimky/f{i+1:04d}.png').convert('RGB').convert('HSV')).astype(int); d=p[263]-p[33]; r=np.arctan2(d[1],d[0]); return i,side(h,p,33,133,r)+side(h,p,362,263,r)
if __name__=='__main__':
    with Pool(4) as pool: D=dict(pool.map(one,range(1174),16))
    A=np.array([D[i] for i in range(1174)]); np.save('brows.npy',A); print('chybi',np.isnan(A).sum(0)); print('klid',np.nanmedian(A[1000:1040],0).round(3))
    for i in (300,430,600,690,60,835,870,510): print(i,A[i].round(2))
