# Mentor: vlastní hladká postavička s rukama. Souřadnice: x doprava, y nahoru, z k divákovi.
import math,numpy as np,bpy
from scipy.interpolate import PchipInterpolator as Pc
from skimage.measure import marching_cubes
from mathutils import Vector,Euler
from tools3d import el,smin,smax,cap,grid,fast,lin,mat
Y=[-.665,-.655,-.63,-.58,-.50,-.38,-.22,-.05,.15,.35,.52,.665,.783,.85,.876]
WX=Pc(Y,[.03,.14,.225,.32,.42,.515,.590,.622,.625,.610,.560,.465,.32,.17,.03])
ZF=Pc(Y,[.12,.27,.36,.44,.505,.555,.585,.595,.590,.575,.525,.44,.31,.17,.03])
ZB=Pc(Y,[.02,.08,.13,.20,.30,.42,.52,.58,.61,.60,.55,.46,.32,.17,.03])
def skull(P,o=0.):
    x,y,z=P; yc=np.clip(y,-.664,.875); w=WX(yc)+o; d=np.where(z>0,ZF(yc),ZB(yc))+o; n=2.25
    r=(((np.abs(x)/np.maximum(w,.01))**n+(np.abs(z)/np.maximum(d,.01))**n)**(1/n)-1)*np.minimum(w,d)*.9
    return np.maximum(r,np.maximum(y-.872-o,-.662-o-y))
EX,EY,MY=.272,.0,-.372
class Pose:
    bLi=.255;bLo=.235;bRi=.255;bRo=.235; tL=.142;uL=-.122;tR=.142;uR=-.122; blL=0.;blR=0.; look=(0.,0.)
    cLx=-.135;cLy=.022;cRx=.135;cRy=.022;mt=-.004;mb=-.012; jaw=0.;smile=.3; yaw=0.;pitch=0.;roll=0.;dx=0.;dy=0.
    hand=None; hx=0.;hy=0.;hz=0.;hr=(0.,0.,0.);hs=1.
def lips(p):
    def f(x):
        xm=(p.cLx+p.cRx)/2; W=max((p.cRx-p.cLx)/2,.045); t=np.clip((x-xm)/W,-1,1); ln=p.cLy+(p.cRy-p.cLy)*(t+1)/2; mid=(p.cLy+p.cRy)/2; q=1-t*t; r=np.sqrt(np.maximum(q,0)); op=min(1,max(0,p.mt-p.mb-.015)/.08)
        return ln+(p.mt-mid)*(.3*r+.7*q), ln+(p.mb-mid)*((.25+.45*op)*r+(.75-.45*op)*q)-.004*r, np.abs(x-xm)-W
    return f
def mouth2d(P,p):
    top,bot,dx=lips(p)(P[0]); y=P[1]-MY; dy=np.maximum(y-top,bot-y); return np.where((dx>0)|(dy>0),np.hypot(np.maximum(dx,0),np.maximum(dy,0)),np.maximum(dx,dy))
def browline(x,p):
    t=(np.abs(x)-.15)/.27; return np.where(x<0,p.bLi+(p.bLo-p.bLi)*t,p.bRi+(p.bRo-p.bRi)*t)
def almond(P,p,g=0.):
    left=P[0]<0; x=np.abs(P[0])-EX; y=P[1]-EY; W=.168+g; t=np.clip(x/W,-1,1); q=np.sqrt(np.maximum(0,1-t*t))*.75+.25*np.maximum(0,1-t*t)
    c=np.where(left,p.blL,p.blR); hi=np.where(left,p.tL,p.tR); lo=np.where(left,p.uL,p.uR); lo2=lo*(1-.62*c); hi=hi*(1-c)+(lo2+.010)*c
    top=(hi+g)*q+.012*x/W; bot=(lo2-g)*q+.008*x/W; top=np.minimum(top,browline(P[0],p)-.050+g); top=np.maximum(top,bot+.004)
    return np.maximum(np.maximum(y-top,bot-y)*.9,np.abs(x)-W)
def drop(v,j):
    t=np.clip((MY+.01-v[:,1])/.24,0,1); w=t*t*(3-2*t); v=v.copy(); v[:,1]-=j*w; return v
RES=.010
def put(name,G,lo,h,smooth,attr=None,jaw=0.):
    v,t,_,_=marching_cubes(G.astype(np.float32),0,spacing=(h,)*3); v+=np.array(lo); raw=v; v=drop(v,jaw) if jaw else v; m=bpy.data.meshes.new(name); fast(m,v,t)
    if attr is not None: c=attr(raw.T); L=m.color_attributes.new('Col','FLOAT_COLOR','POINT'); L.data.foreach_set('color',np.column_stack([c,np.ones(len(c))]).astype(np.float32).ravel())
    o=bpy.data.objects.new(name,m); bpy.context.collection.objects.link(o)
    if smooth: s=o.modifiers.new('s','SMOOTH'); s.iterations=smooth; s.factor=.5
    return o
def shape(name,f,lo,hi,h,smooth=2,attr=None): return put(name,f(grid(lo,hi,h)),lo,h,smooth,attr)
SKIN=lin('f9c6a6'); HAIR=lin('4b3326')
def skinmat(attr=True): return mat('kuze'+('' if attr else 'ruka'),None if attr else SKIN,rough=.52,sss=.38,attr=attr,spec=.22,scale=.06,rad=(1,.38,.22))
def eyeball(P,o=0.): return el([np.abs(P[0]),P[1],P[2]],(EX-.004,EY,.352),(.212+o,.190+o,.196+o))
def base(P):
    a=[np.abs(P[0]),P[1],P[2]]; d=skull(P)
    d=smin(d,el(a,(.30,-.25,.38),(.20,.16,.16)),.20)
    d=smin(d,eyeball(P,.014),.060)
    d=smin(d,el(P,(0,-.170,.600),(.088,.074,.080)),.050); d=smin(d,cap(P,(0,.02,.53),(0,-.12,.565),.03,.045),.12)
    ear=el(a,(.640,-.075,-.03),(.090,.150,.062)); ear=smax(ear,-el(a,(.672,-.062,.045),(.055,.100,.055)),.04); return smin(d,ear,.045)
def face(P,p,d):
    a=[np.abs(P[0]),P[1],P[2]]
    if p.smile>.02: d=smin(d,el(a,(.31,-.215+.03*p.smile,.40+.055*p.smile),(.145,.10,.10)),.12)
    m=mouth2d(P,p); fr=skull(P); roll=np.sqrt(np.maximum(m,0)**2+(fr+.002)**2)-.017; d=smin(d,np.maximum(roll,-P[2]),.06)
    if p.mt-p.mb>.030: d=smax(d,-np.maximum(m,.28-P[2]),.022)
    e=np.where(np.where(P[0]<0,p.blL,p.blR)<.9,almond(P,p),1.); return smax(d,-np.maximum(e,.28-P[2]),.012)
CACHE={}
def hairline(P):  # <0 = vlasy; oblé čelo, krátké boky s kotletou
    x=np.abs(P[0]); y=P[1]; z=P[2]; front=.505-1.9*np.maximum(0,x-.34)**1.6
    f=front-y; side=np.where(z<.30,np.maximum(.02+.25*np.maximum(0,z+.05)-y,(z-.17-.35*np.maximum(0,y-.05))),1.); return smin(f,side,.05)
def paint(p):
    lipc=lin('d8937c')
    def f(v):
        P=v; c=np.tile(SKIN,(v.shape[1],1)); fr=P[2]>.2; a=np.abs(P[0])
        def mix(c,t,w): w=np.clip(w,0,1)[:,None]; return c*(1-w)+t*w
        c=mix(c,SKIN*np.array([1.03,.72,.64]),.40*np.exp(-(((a-.37)/.14)**2+((P[1]+.22)/.10)**2))*fr); c=mix(c,SKIN*np.array([1.02,.80,.74]),.32*np.exp(-((P[0]/.09)**2+((P[1]+.17)/.08)**2))*fr)
        m=mouth2d(P,p); s=skull(P); lo=(P[1]<-.24)*fr; c=mix(c,lipc,.62*np.clip(1-(m-.012)/.020,0,1)*lo); c=mix(c,lin('6b1f22'),np.clip((-.022-s)/.02,0,1)*(m<.01)*lo); return c
    return f
def build(p):
    lo=np.array((-.80,-.76,-.70)); hi=(.80,1.02,.76); h=RES
    if 'F' not in CACHE:
        P=grid(lo,hi,h); G=base(P).astype(np.float32); a=np.array((-.54,-.70,.18)); b=np.array((.54,.22,.75)); i0=np.round((a-lo)/h).astype(int); i1=np.minimum(np.round((b-lo)/h).astype(int),G.shape); sl=tuple(slice(*q) for q in zip(i0,i1)); CACHE['F']=(G,sl,[c[sl].copy() for c in P])
    G,sl,Q=CACHE['F']; G=G.copy(); G[sl]=face(Q,p,G[sl]); put('kuze',G,lo,h,3,paint(p),p.jaw).data.materials.append(skinmat())
    def eyecol(v):
        s=np.where(v[0]>0,1,-1); lx=p.look[0]*.075+.002*s; ly=p.look[1]*.055+.004; ex=v[0]-s*(EX-.004)-lx; ey=v[1]-EY-ly; r=np.hypot(ex,ey)/.112; sm=lambda a,b:(lambda t:(t*t*(3-2*t))[:,None])(np.clip((r-a)/(b-a),0,1))
        g=np.clip(.5-ey/.20,0,1)[:,None]; ir=lin('3b2412')[None]*(1-g)+lin('9a6a3c')[None]*g; c=ir*(1-sm(.84,.97))+lin('24140b')*sm(.84,.97)
        c=c*(1-sm(1.0,1.05))+lin('fcfcfe')*sm(1.0,1.05); c=c*sm(.56,.62)+lin('060404')*(1-sm(.56,.62)); q=np.clip((np.hypot(ex+.042,ey-.046)-.026)/.006,0,1)[:,None]; q2=np.clip((np.hypot(ex-.040,ey+.045)-.010)/.006,0,1)[:,None]; c=c*q+(1-q); return c*(.55+.45*q2)+.45*(1-q2)
    shape('oci',eyeball,(-.52,-.22,.14),(.52,.22,.58),RES*.62,1,eyecol).data.materials.append(mat('oci',rough=.35,attr=True,spec=.25))
    def lash(P):
        x=np.abs(P[0])-EX; left=P[0]<0; c=np.where(left,p.blL,p.blR); lo=np.where(left,p.uL,p.uR); up=(P[1]-EY)>.045*(1-c)+(lo*.38-.05)*c; tt=np.clip(1-(x/.172)**2,0,1)
        t=np.clip(x/.150,-1,1); shut=np.sqrt((P[1]-EY+.012+.040*(1-t*t))**2+np.maximum(np.abs(x)-.140,0)**2+(base(P)-.002)**2)-.0135*np.clip(1-t*t,0,1)**.35
        return np.where(c>=.9,shut,np.where(up&(np.abs(x)<.171),np.sqrt(almond(P,p)**2+eyeball(P,.013)**2)-.0095*tt**.45,.05))
    shape('rasy',lash,(-.50,-.16,.20),(.50,.20,.62),.0045,2).data.materials.append(mat('rasy',lin('1c110c'),.5))
    def brow(P):  # měkký oblouk, uvnitř silnější, ke spánku se zužuje
        x=np.abs(P[0])-.285; t=np.clip((x+.150)/.30,0,1); y=P[1]-EY-browline(P[0],p)-.046*np.sin(np.pi*np.clip(t*.8+.05,0,1))+.022; hh=.035-.017*t**1.7
        q=np.hypot(np.maximum(np.abs(x)-.130,0),y)-hh if False else np.sqrt(np.maximum(np.abs(x)-.128,0)**2+y**2)-hh
        return smax(q,np.abs(base(P)-.002)-.020,.024)
    shape('oboci',brow,(-.50,.02,.24),(.50,.44,.70),RES*.7,3).data.materials.append(mat('oboci',lin('4a3529'),.75,spec=.15))
    if p.mt-p.mb<=.030:
        def line(P):
            top,bot,dx=lips(p)(P[0]); W=(p.cRx-p.cLx)/2; u=np.clip(1-(np.maximum(dx+W,0)/W)**2,0,1); return np.sqrt((P[1]-MY-(top+bot)/2)**2+np.maximum(dx,0)**2+(face(P,p,base(P))-.002)**2)-.0125*u**.3-.002
        shape('linka',line,(-.30,-.52,.36),(.30,-.24,.68),.0045,3).data.materials.append(mat('linka',lin('7d3a30'),.6,spec=.1))
    if p.mt-p.mb>.030:
        inside=lambda P:mouth2d(P,p)-.010
        def teeth(P): z=np.sqrt(np.maximum(0,.545**2-(P[0]*1.05)**2)); top=lips(p)(P[0])[0]; return np.maximum(smax(np.abs(P[2]-z+.045)-.022,MY+top-.050-P[1],.03),inside(P))
        T=teeth(grid((-.30,-.80,.18),(.30,-.22,.60),.007))
        if T.min()<0: put('zuby',T,(-.30,-.80,.18),.007,3).data.materials.append(mat('zuby',lin('fdfcf8'),.3,sss=.2))
        ty=MY+p.mb-.015; T=np.maximum(el(grid((-.24,-.86,.14),(.24,-.24,.58),.010),(( p.cLx+p.cRx)/2,ty,.40),(.125,.070,.13)),mouth2d(grid((-.24,-.86,.14),(.24,-.24,.58),.010),p)-.02)
        if T.min()<0: put('jazyk',T,(-.24,-.86,.14),.010,3).data.materials.append(mat('jazyk',lin('ea827c'),.4,sss=.5))
    if 'vlasy' not in bpy.data.objects: hair()
def lock(P,pts,r):  # pramen: řetěz kuželů po křivce
    pts=np.array(pts,float); n=9; t=np.linspace(0,1,n)[:,None]; c=(1-t)**2*pts[0]+2*t*(1-t)*pts[1]+t*t*pts[2]; u=t[:,0]; rr=r*np.interp(u,[0,.25,.6,.85,1],[.72,1.,.95,.62,.22]); d=np.full(P[0].shape,9.,np.float32)
    for i in range(n-1): d=np.minimum(d,cap(P,c[i],c[i+1],rr[i],rr[i+1]))
    return d
def hair():
    hm=mat('vlasy',HAIR,rough=.50,spec=.30); lo,hi=(-.80,-.10,-.76),(.80,1.30,.80); P=grid(lo,hi,.010); s=skull(P)
    capd=smax(s-.026-.020*np.clip((P[1]-.15)/.4,0,1),hairline(P),.035)
    vol=smin(el(P,(.01,.55,-.05),(.575,.385,.575)),el(P,(-.08,.66,.16),(.40,.205,.34)),.16)  # krátký sestřih těsně u hlavy
    L=[]  # nízké prameny: od čela vlevo nahoru a doprava, do špičky
    for a,b,c,q in (((-.47,.50,.33),(-.50,.68,.34),(-.36,.80,-.02),.066),((-.38,.535,.45),(-.39,.78,.48),(-.12,.87,.06),.074),((-.24,.555,.52),(-.20,.83,.56),(.12,.89,.10),.078),((-.08,.56,.545),(.00,.81,.58),(.31,.83,.12),.078),((.09,.555,.53),(.20,.76,.56),(.45,.73,.10),.074),((.25,.535,.48),(.36,.67,.49),(.555,.60,.06),.066)):
        L.append(lock(P,[a,b,c],q))
    q=L[0]
    for l in L[1:]: q=smin(q,l,.016)
    q=smin(q,vol,.030)
    put('vlasy',smin(capd,q,.045),lo,.010,3).data.materials.append(hm)
# --- ruce --------------------------------------------------------------
def hand(kind):
    n='ruka-'+kind
    if n in bpy.data.objects: return bpy.data.objects[n]
    lo,hi,h=(-.42,-.36,-.22),(.36,.50,.26),.008; P=grid(lo,hi,h); f=[]
    if kind in('wave','stop'):
        sp=1. if kind=='wave' else .35; palm=smin(el(P,(0,-.05,0),(.155,.165,.070)),cap(P,(0,-.14,0),(0,-.24,-.01),.095,.085),.08)
        for i,(x,l) in enumerate(((-.112,.215),(-.038,.255),(.040,.240),(.112,.185))): a=(x/.112)*.36*sp; f.append(cap(P,(x*.95,.04,.0),(x+math.sin(a)*l,.05+math.cos(a)*l,.012),.050,.045))
        th=smin(cap(P,(-.09,-.12,.03),(-.195,-.02,.04),.056,.050),cap(P,(-.195,-.02,.04),(-.225,.065,.035),.050,.041),.03)
    elif kind in('thumb','point','think','draw'):
        palm=smin(el(P,(.03,-.02,-.035),(.150,.150,.085)),cap(P,(.09,-.04,-.03),(.21,-.07,-.04),.100,.088),.08)
        for i in range(4):
            y=.085-.072*i
            if i==0 and kind=='draw': f.append(smin(cap(P,(.05,y,.03),(-.10,y+.045,.060),.050,.047),cap(P,(-.10,y+.045,.060),(-.225,y-.035,.075),.047,.040),.02))
            elif i==0 and kind!='thumb': f.append(smin(cap(P,(.05,y,.03),(-.12,y+.01,.045),.050,.046),cap(P,(-.12,y+.01,.045),(-.275,y+.012,.035),.046,.038),.02))
            else: f.append(smin(cap(P,(.07,y,.02),(-.095+.012*i,y,.040),.046,.044),cap(P,(-.095+.012*i,y,.045),(-.02,y-.004,.085),.044,.038),.02))
        th=smin(cap(P,(.07,.05,.03),(.02,.17,.045),.058,.052),cap(P,(.02,.17,.045),(.0,.285,.03),.052,.042),.03) if kind=='thumb' else smin(cap(P,(.08,.02,.05),(.0,.055,.115),.055,.048),cap(P,(.0,.055,.115),(-.085,.025,.120),.048,.038),.03)
    d=palm
    q=f[0]
    for g in f[1:]: q=smin(q,g,.010)
    d=smin(smin(d,q,.022 if kind in('wave','stop') else .030),th,.030); o=put(n,d,lo,h,4); o.data.materials.append(bpy.data.materials.get('kuzeruka') or skinmat(False))
    if kind=='draw':  # tužka mezi palcem a ukazovákem: dřevo, hrot, guma
        a,b=Vector((-.40,-.13,.115)),Vector((.30,.31,.150)); u=(b-a).normalized()
        def part(m,t0,t1,r0,r1,col,v=6):
            bpy.ops.mesh.primitive_cone_add(vertices=v,radius1=r0,radius2=r1,depth=t1-t0); q=bpy.context.object; q.name='ruka-draw-'+m; c=a+u*((t0+t1)/2); q.location=(c.x,-c.z,c.y); w=Vector((u.x,-u.z,u.y)); q.rotation_euler=w.to_track_quat('Z','Y').to_euler(); q.data.materials.append(mat('tuzka-'+m,lin(col),rough=.35)); q.parent=o
        part('tuha',0,.045,.002,.013,'2b2d36',24); part('drevo',.045,.135,.013,.036,'f0c999',24); part('barva',.135,.70,.038,.038,'ffb020'); part('kov',.70,.745,.040,.040,'c9ced8',24); part('guma',.745,.82,.038,.034,'ff7f8f',24)
    return o
def studio(p,size,samples,path,view=2.24,cx=0.,cy=.14):
    sc=bpy.context.scene; D=bpy.data.objects; first='hlava' not in D
    for n in ('hlava','drzak'):
        if n not in D: bpy.context.collection.objects.link(bpy.data.objects.new(n,None))
    root=D['hlava']
    for o in D:
        if o.type=='MESH' and not o.name.startswith('ruka'): o.parent=root
    root.rotation_euler=(p.pitch,p.roll,p.yaw); root.location=(p.dx,0,p.dy)
    for o in D:
        if o.name.startswith('ruka'): o.hide_render=True
    if p.hand: o=hand(p.hand); o.hide_render=False; [setattr(q,'hide_render',False) for q in o.children]; o.location=(p.hx,-p.hz,p.hy); o.rotation_euler=Euler((p.hr[0],p.hr[2],p.hr[1]),'XYZ'); o.scale=(p.hs,)*3
    if first:
        def area(loc,size,power,col=(1,1,1)):
            l=bpy.data.lights.new('l','AREA'); l.size=size; l.energy=power; l.color=col; o=bpy.data.objects.new('l',l); o.location=loc; o.rotation_euler=(Vector((0,0,.05))-Vector(loc)).to_track_quat('-Z','Y').to_euler(); bpy.context.collection.objects.link(o)
        area((-1.6,-3.8,3.4),3.0,190,(1,.97,.94)); area((3.0,-3.0,1.0),3.4,34,(1,.95,.91)); area((-2.6,1.8,1.8),1.8,30,(1,.95,.9)); area((2.6,2.0,2.0),1.8,34,(1,.95,.9)); area((0,-3.4,-2.6),3.0,12,(1,.90,.85))
        sc.world=bpy.data.worlds.new('w'); bg=sc.world.node_tree.nodes['Background']; bg.inputs[0].default_value=(1,1,1,1); bg.inputs[1].default_value=.34
        cam=bpy.data.cameras.new('c'); c=bpy.data.objects.new('c',cam); c.location=(cx,-6.6,cy); c.rotation_euler=(math.pi/2,0,0); cam.sensor_width=36; cam.lens=36*6.6/view; bpy.context.collection.objects.link(c); sc.camera=c
        sc.render.engine='CYCLES'; sc.cycles.samples=samples; sc.cycles.use_denoising=True; sc.cycles.device='CPU'; sc.cycles.max_bounces=5; sc.render.film_transparent=True; sc.render.resolution_x=sc.render.resolution_y=size; sc.view_settings.view_transform='Standard'
    sc.render.filepath=path; bpy.ops.render.render(write_still=True)
def clear():
    for o in [o for o in bpy.data.objects if o.type=='MESH' and o.name!='vlasy' and not o.name.startswith('ruka')]: bpy.data.meshes.remove(o.data)
    for m in [m for m in bpy.data.materials if not m.users]: bpy.data.materials.remove(m)
