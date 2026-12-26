# Pohyb z nahrávky -> čísla pro vlastní hlavu. Vstup: body obličeje po snímcích (track.pkl), výstup: motion.json.
import pickle, json, math, numpy as np
from scipy.ndimage import gaussian_filter1d as g1
R=pickle.load(open('track.pkl','rb')); N=1174; idx=sorted(R)
U=161.  # bodů obrazu na jednotku modelu (vzdálenost očí)
def one(p,b,M):
    Q=M[:3,:3]; Q=Q/np.cbrt(np.linalg.det(Q)); yaw=math.atan2(Q[0,2],Q[2,2]); pitch=math.asin(-np.clip(Q[1,2],-1,1)); roll=math.atan2(Q[1,0],Q[1,1])
    q=p.copy(); q[:,1]*=-1; q[:,2]*=-1; c=q[[33,263]].mean(0); s=(q-c)@Q/U   # zpět do čelního pohledu
    e=np.linalg.norm(s[33,:2]-s[263,:2]); f=lambda k:s[k,:2]
    br=lambda ks:np.mean([s[k,1] for k in ks])
    eye=lambda a,b2,c2,d:np.linalg.norm(s[a,:2]-s[b2,:2])/np.linalg.norm(s[c2,:2]-s[d,:2])
    n=s[2,:2]
    return dict(yaw=yaw,pitch=pitch,roll=roll,tx=p[[33,263],0].mean(),ty=p[[33,263],1].mean(),
      bLi=br((55,107,65)),bLo=br((46,70,53)),bRi=br((285,336,295)),bRo=br((276,300,283)),
      blL=b['eyeBlinkRight'],blR=b['eyeBlinkLeft'],sq=(b['eyeSquintLeft']+b['eyeSquintRight'])/2,wd=(b['eyeWideLeft']+b['eyeWideRight'])/2,
      gx=(b['eyeLookInRight']+b['eyeLookOutLeft']-b['eyeLookOutRight']-b['eyeLookInLeft'])/2,gy=(b['eyeLookUpLeft']+b['eyeLookUpRight']-b['eyeLookDownLeft']-b['eyeLookDownRight'])/2,
      cLx=f(78)[0]-n[0],cLy=f(78)[1],cRx=f(308)[0]-n[0],cRy=f(308)[1],mt=f(13)[1],mb=f(14)[1],mx=f(13)[0]-n[0],jaw=f(152)[1],smile=(b['mouthSmileLeft']+b['mouthSmileRight'])/2,sneer=(b['noseSneerLeft']+b['noseSneerRight'])/2)
D=[one(*R[i]) for i in idx]; K=list(D[0]); T={k:np.interp(np.arange(N),idx,[d[k] for d in D]) for k in K}
T={k:g1(v,.35 if k.startswith('bl') else .8) for k,v in T.items()}
calm=slice(1000,1040); zero={k:float(np.median(v[calm])) for k,v in T.items()}
json.dump({'n':N,'zero':zero,'t':{k:np.round(v,4).tolist() for k,v in T.items()}},open('motion.json','w'))
if __name__=='__main__':
    print('klid',{k:round(v,2) for k,v in zero.items()})
    for i in (300,430,600,690,60,835,870,510): print(i,' '.join(f'{k}:{T[k][i]-zero[k]:+.2f}' for k in K if k not in('tx','ty')))
