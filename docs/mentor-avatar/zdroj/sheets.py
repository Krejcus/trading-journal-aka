# Hotové snímky -> jeden list webp na situaci a meta.json
import json,os,sys,numpy as np
from PIL import Image
CLIPS={'calm':(996,1046),'talk':(256,342),'think':(413,458),'point':(666,691),'remind':(12,64),'warn':(539,640),'doubt':(858,890),'praise':(822,846),'comfort':(497,528)}
S=320;W=8;meta={}
for n,(a,b) in CLIPS.items():
    fr=[Image.open(f'film/{i:04d}.png').convert('RGBA') for i in range(a,b+1)]
    sh=Image.new('RGBA',(W*S,-(-len(fr)//W)*S)); [sh.paste(f,(k%W*S,k//W*S)) for k,f in enumerate(fr)]; sh.save(f'{n}.webp',quality=80,method=4,alpha_quality=90); meta[n]={'n':len(fr),'t':[np.asarray(f.convert('L').resize((14,14))).ravel().tolist() for f in fr]}; print(n,len(fr),os.path.getsize(f'{n}.webp')//1024,'kB')
json.dump({'S':S,'W':W,'clips':meta},open('meta.json','w'))
