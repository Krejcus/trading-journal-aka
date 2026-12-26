# Hlava mentora: tvar z přesných křivek (numpy), materiály a světlo v Blenderu (Cycles).
import sys, math, numpy as np, bpy, bmesh
from scipy.interpolate import PchipInterpolator as Pc
from skimage.measure import marching_cubes
from mathutils import Vector
def el(P,c,r): 
    q=[(P[i]-c[i])/r[i] for i in range(3)]; a=np.sqrt(sum(v*v for v in q)); b=np.sqrt(sum((v/r[i])**2 for i,v in enumerate(q))); return a*(a-1)/np.maximum(b,1e-4)
def smin(a,b,k): h=np.maximum(k-np.abs(a-b),0)/k; return np.minimum(a,b)-h*h*k*.25
def smax(a,b,k): return -smin(-a,-b,k)
def cap(P,a,b,ra,rb):
    a=np.array(a);b=np.array(b);c=b-a; t=np.clip(sum((P[i]-a[i])*c[i] for i in range(3))/max(c@c,1e-9),0,1); return np.sqrt(sum((P[i]-a[i]-c[i]*t)**2 for i in range(3)))-(ra+(rb-ra)*t)
Y=[-.745,-.735,-.70,-.65,-.55,-.40,-.25,0,.3,.5,.7,.85,.95,.99]
WX=Pc(Y,[.02,.13,.24,.315,.42,.51,.555,.575,.578,.56,.50,.40,.24,.03])
ZF=Pc(Y,[.10,.24,.36,.44,.515,.565,.585,.585,.575,.545,.47,.36,.21,.03])
ZB=Pc(Y,[.02,.10,.16,.22,.32,.42,.50,.58,.62,.60,.52,.40,.24,.03])
def skull(P,o=0.):
    x,y,z=P; yc=np.clip(y,-.744,.989); w=WX(yc)+o; d=np.where(z>0,ZF(yc),ZB(yc))+o
    f=(np.abs(x)/np.maximum(w,.01))**2.35+(np.abs(z)/np.maximum(d,.01))**2.35
    r=(f**(1/2.35)-1)*np.minimum(w,d)*.92
    return np.maximum(r,np.maximum(y-.985-o,-.742-o-y))
def grid(lo,hi,h): 
    ax=[np.arange(lo[i],hi[i]+h,h,dtype=np.float32) for i in range(3)]; return np.meshgrid(*ax,indexing='ij')
JAW=0.;RLASH=.0035
def fast(m,v,t):
    n=len(t); m.vertices.add(len(v)); m.vertices.foreach_set('co',np.column_stack([v[:,0],-v[:,2],v[:,1]]).astype(np.float32).ravel()); m.loops.add(n*3); m.loops.foreach_set('vertex_index',t.astype(np.int32).ravel()); m.polygons.add(n); m.polygons.foreach_set('loop_start',np.arange(0,n*3,3,dtype=np.int32)); m.polygons.foreach_set('loop_total',np.full(n,3,dtype=np.int32)); m.update(calc_edges=True); m.shade_smooth()
def mesh(name,f,lo,hi,h,smooth=2,attr=None,G=None):
    v,t,_,_=marching_cubes(f(grid(lo,hi,h)).astype(np.float32) if G is None else G,0,spacing=(h,)*3); v+=np.array(lo); raw=v; v=drop(v,JAW) if name in('kuze',) else v
    m=bpy.data.meshes.new(name); fast(m,v,t)
    if attr is not None:
        c=attr(raw.T); L=m.color_attributes.new('Col','FLOAT_COLOR','POINT'); L.data.foreach_set('color',np.column_stack([c,np.ones(len(c))]).astype(np.float32).ravel())
    o=bpy.data.objects.new(name,m); bpy.context.collection.objects.link(o)
    if smooth: s=o.modifiers.new('s','SMOOTH'); s.iterations=smooth; s.factor=.5
    return o
def lin(h): c=[int(h[i:i+2],16)/255 for i in (0,2,4)]; return np.array([(x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4) for x in c])
def mat(name,col=None,rough=.5,sss=0.,coat=0.,spec=.5,attr=False,rad=(1,.35,.18),scale=.09):
    m=bpy.data.materials.new(name); n=m.node_tree.nodes; b=n['Principled BSDF']
    if attr: a=n.new('ShaderNodeVertexColor'); a.layer_name='Col'; m.node_tree.links.new(a.outputs['Color'],b.inputs['Base Color'])
    else: b.inputs['Base Color'].default_value=(*col,1)
    b.inputs['Roughness'].default_value=rough; b.inputs['Subsurface Weight'].default_value=sss; b.inputs['Subsurface Radius'].default_value=rad; b.inputs['Subsurface Scale'].default_value=scale; b.inputs['Coat Weight'].default_value=coat; b.inputs['Coat Roughness'].default_value=.08; b.inputs['Specular IOR Level'].default_value=spec
    return m
# --- výraz -------------------------------------------------------------
EX,EY=.283,.015
class Pose:
    # obočí: výška nad okem (vnitřní, vnější) vlevo a vpravo z pohledu diváka; víčka; pusa: koutky, horní a dolní okraj
    bLi=.273;bLo=.262;bRi=.273;bRo=.262; tL=.122;uL=-.108;tR=.122;uR=-.108; blL=0.;blR=0.; look=(0.,0.)
    cLx=-.185;cLy=.004;cRx=.185;cRy=.004;mt=.004;mb=-.010; jaw=0.;smile=0.; yaw=0.;pitch=0.;roll=0.;dx=0.;dy=0.
MY=-.435
def lips(p,g=0.):
    def f(x):
        xm=(p.cLx+p.cRx)/2; W=max((p.cRx-p.cLx)/2,.05); t=np.clip((x-xm)/W,-1,1); ln=p.cLy+(p.cRy-p.cLy)*(t+1)/2; mid=(p.cLy+p.cRy)/2; q=1-t*t; r=np.sqrt(np.maximum(q,0)); sh=.35*r+.65*q
        top=ln+(p.mt-mid)*sh; bot=ln+(p.mb-mid)*sh-.003; return top,bot,np.abs(x-xm)-W
    return f
def mouth2d(P,p,g=0.):
    top,bot,dx=lips(p)(P[0]); y=P[1]-MY; dy=np.maximum(y-top,bot-y); return np.where((dx>0)|(dy>0),np.hypot(np.maximum(dx,0),np.maximum(dy,0)),np.maximum(dx,dy))
def browline(x,p):  # výška obočí nad okem na místě x
    a=np.abs(x); t=(a-.175)/.25; L=p.bLi+(p.bLo-p.bLi)*t; Q=p.bRi+(p.bRo-p.bRi)*t; return np.where(x<0,L,Q)
def almond(P,p,g=0.):
    left=P[0]<0; x=np.abs(P[0])-EX; y=P[1]-EY; W=.160+g; t=np.clip(x/W,-1,1); q=np.sqrt(np.maximum(0,1-t*t))*.55+.45*np.maximum(0,1-t*t)
    c=np.where(left,p.blL,p.blR); hi=np.where(left,p.tL,p.tR); lo=np.where(left,p.uL,p.uR); lo2=lo*(1-.45*c); hi=hi*(1-c)+(lo2+.012)*c
    top=(hi+g)*q+.016*x/W; bot=(lo2-g)*q+.012*x/W; top=np.minimum(top,browline(P[0],p)-.058+g); top=np.maximum(top,bot+.004)
    return np.maximum(np.maximum(y-top,bot-y)*.9,np.abs(x)-W)
CACHE={}
def drop(v,j):  # brada klesá s otevřenou pusou
    t=np.clip((-.42-v[:,1])/.30,0,1); w=t*t*(3-2*t); v=v.copy(); v[:,1]-=j*w; return v
def facemesh(face,base,paint):
    lo=np.array((-.80,-.80,-.68)); hi=(.80,1.02,.80); h=RES
    if 'F' not in CACHE:
        P=grid(lo,hi,h); G=base(P).astype(np.float32); a=np.array((-.56,-.76,.20)); b=np.array((.56,.24,.79)); i0=np.round((a-lo)/h).astype(int); i1=np.minimum(np.round((b-lo)/h).astype(int),G.shape); sl=tuple(slice(*q) for q in zip(i0,i1)); CACHE['F']=(G,sl,[c[sl].copy() for c in P])
    G,sl,Q=CACHE['F']; G=G.copy(); G[sl]=face(Q,G[sl]); return mesh('kuze',None,lo,hi,h,2,paint,G)
def build(p):
    skin=lin('f2bf9e'); dark=lin('b98a66'); lipc=lin('cf8d76'); hairc=lin('46352a')
    def eyeball(P,o=0.): return el([np.abs(P[0]),P[1],P[2]],(EX-.004,EY,.400),(.186+o,.176+o,.150+o))
    def base(P):
        a=[np.abs(P[0]),P[1],P[2]]; d=skull(P)
        d=smax(d,-el(a,(EX-.02,EY+.02,.655),(.215,.15,.115)),.16)                # očnice
        d=smin(d,el(a,(.20,.19,.50),(.19,.055,.08)),.13)                        # nadočnicový oblouk
        d=smin(d,el(a,(.31,-.27,.41),(.17,.13,.12)),.20)                        # tváře
        d=smin(d,eyeball(P,.021),.050)
        d=smin(d,cap(P,(0,.03,.525),(0,-.17,.575),.040,.050),.12)                # hřbet nosu
        d=smin(d,el(P,(0,-.215,.640),(.112,.094,.104)),.030)                    # špička
        d=smin(d,el(a,(.078,-.232,.590),(.046,.042,.050)),.035)
        d=smax(d,-el(a,(.044,-.296,.630),(.024,.018,.045)),.02)
        ear=el(a,(.606,-.095,-.05),(.115,.195,.075)); ear=smax(ear,-el(a,(.648,-.075,.035),(.075,.135,.060)),.035); ear=smin(ear,el(a,(.588,-.12,.005),(.045,.075,.040)),.03)
        d=smin(d,ear,.035); d=smin(d,el(P,(0,-.60,.42),(.15,.09,.10)),.12); return d
    def face(P,d=None):
        d=base(P) if d is None else d; a=[np.abs(P[0]),P[1],P[2]]
        if p.smile>.02: d=smin(d,el(a,(.325,-.240+.03*p.smile,.36+.085*p.smile),(.14,.095,.10)),.12)
        lip=mouth2d(P,p,.0); front=skull(P)
        roll=np.sqrt(np.maximum(lip,-.02)**2*(lip>0)+(np.minimum(lip,0))**2+(front-.004)**2)-.024
        d=smin(d,np.maximum(roll,-P[2]),.055)                                    # rty
        d=smax(d,-np.maximum(mouth2d(P,p),.30-P[2]),.018)                        # pusa
        d=smax(d,-np.maximum(almond(P,p),.33-P[2]),.016)                         # víčka
        return d
    def paint(v):
        P=v; c=np.tile(skin,(v.shape[1],1)); m=mouth2d(P,p); fr=P[2]>.25
        def mix(c,t,w): w=np.clip(w,0,1)[:,None]; return c*(1-w)+t*w
        a=np.abs(P[0]); c=mix(c,skin*np.array([1.03,.74,.66]),.38*np.exp(-(((a-.36)/.15)**2+((P[1]+.25)/.12)**2))*fr)
        c=mix(c,skin*np.array([1.02,.80,.74]),.35*np.exp(-((P[0]/.10)**2+((P[1]+.22)/.09)**2))*fr)
        c=mix(c,lipc,.85*np.clip(1-(m-.022)/.016,0,1)*fr*(P[1]<-.22)); s=skull(P)
        c=mix(c,lin('4a1414'),(np.clip((-.028-s)/.02,0,1))*(m<.01)*fr*(P[1]<-.22))
        c=mix(c,lin('6e4a35'),.45*np.clip(1-np.abs(almond(P,p))/.012,0,1)*fr*(P[1]>-.16)*(P[1]<.20))
        # krátké vlasy po stranách přecházejí do kůže
        f=side(P); c=mix(c,hairc*.9,np.clip(-f/.022,0,1)*np.clip((P[1]+.06)/.38,0,1)**.8); return c
    def side(P):  # <0 = tam rostou vlasy
        x=np.abs(P[0]); y=P[1]; ear=.02-np.hypot(np.maximum(0,.24-np.hypot((y+.09),(P[2]+.03)*1.2)),0); bx=.560-.80*np.maximum(0,y-.34)**1.75-.02*np.clip(-y/.2,0,1); front=-smax(x-bx,y-.655,.20)
        t=np.where(P[2]>.0,front,np.minimum(front,-.25+1.0*np.maximum(0,P[2]+.12)*0)); return np.maximum(np.maximum(t,(-.15-.30*np.clip(-P[2]/.3,0,1))-y),np.where(P[2]>-.16,np.where(y<.13,(x-.574)*8,-1),-1))
    sk=facemesh(face,base,paint); sk.data.materials.append(mat('kuze',rough=.48,sss=.30,attr=True,spec=.28,scale=.05))
    # oči: bělmo, duhovka a zornička podle směru pohledu
    def eyecol(v):
        s=np.where(v[0]>0,1,-1); ex=v[0]-s*(EX-.004); ey=v[1]-EY; lx=p.look[0]*.07+.004*s; ly=p.look[1]*.045-.008; r=np.hypot(ex-lx,ey-ly)/.108
        c=np.tile(lin('fbfbfd'),(v.shape[1],1)); th=np.arctan2(ey-ly,ex-lx); ir=lin('4a3118')[None]*(1-np.clip((r-.55)/.35,0,1))[:,None]+lin('7c5a36')[None]*np.clip((r-.55)/.35,0,1)[:,None]
        ir=ir*(1+.12*np.sin(th*23)*np.sin(th*9+1))[:,None]*(1+.75*np.clip(-(ey-ly)/.09,0,1))[:,None]
        def sm(a,b): t=np.clip((r-a)/(b-a),0,1); return (t*t*(3-2*t))[:,None]
        c=ir*(1-sm(.88,.93))+lin('2a1a0f')*sm(.88,.93)*(1-sm(1.0,1.05))+c*sm(1.0,1.05); c=c*sm(.60,.65)+lin('050403')*(1-sm(.60,.65)); q=np.clip((np.hypot(ex-lx+.040,ey-ly-.040)-.021)/.006,0,1)[:,None]; return c*q+(1-q)
    ey=mesh('oci',lambda P:eyeball(P),(-.55,-.20,.20),(.55,.24,.58),RES*.62,1,eyecol); ey.data.materials.append(mat('oci',rough=.6,attr=True,coat=0.,spec=.1))
    # řasy: tmavá linka po horním víčku
    def lash(P):
        g=almond(P,p); x=np.abs(P[0])-EX; left=P[0]<0; c=np.where(left,p.blL,p.blR); lo=np.where(left,p.uL,p.uR); up=(P[1]-EY)>.02*(1-c)+(lo*.55-.05)*c; tt=np.clip(1-(x/.166)**2,0,1); ring=np.sqrt(g**2+(eyeball(P,.017))**2)-.0088*tt**.5; return np.where(up&(np.abs(x)<.164),ring,.05)
    la=mesh('rasy',lash,(-.55,-.14,.25),(.55,.20,.62),RLASH,2); la.data.materials.append(mat('rasy',lin('150d0a'),.5))
    # obočí sedí na čele
    def brow(P):
        x=np.abs(P[0])-.290; y=P[1]-EY-browline(P[0],p)-.018*(1-(x/.17)**2)+.006; t=np.clip((x+.17)/.34,0,1); h=.037-.017*t**1.6; rr=.018
        q=np.sqrt(np.maximum(np.abs(x)-(.176-rr),0)**2+np.maximum(np.abs(y)-(h-rr),0)**2)-rr
        return smax(q,np.abs(np.minimum(base(P),.2)-.002)-.020,.016)
    br=mesh('oboci',brow,(-.56,.01,.20),(.56,.42,.66),RES*.7,3); br.data.materials.append(mat('oboci',lin('4a392d'),.75,spec=.2))
    # zuby a jazyk
    if p.mt-p.mb>.028:
        def teeth(P):
            z=np.sqrt(np.maximum(0,.535**2-(P[0]*1.05)**2)); sl=np.abs(P[2]-z+.045)-.020; g=p.mt-p.mb; kk=np.clip((p.smile-.25)/.25,0,1)*np.clip((.21-g)/.09,0,1); e=-.045-.035*kk; u=smax(sl,np.abs(P[1]-MY-e-.07+.012*(P[0]/.2)**2)-.07,.02)
            w=smax(sl+.004,np.abs(P[1]-(MY-.138-.16*(1-kk)+.02*(P[0]/.2)**2))-.046,.02) if kk>.01 else np.full_like(sl,1.)
            return np.maximum(np.maximum(np.minimum(u,w),np.abs(P[0])-.31),mouth2d(P,p)-.012)
        tg=teeth(grid((-.33,-.90,.16),(.33,-.30,.60),.007)); te=mesh('zuby',None,(-.33,-.90,.16),(.33,-.30,.60),.007,2,None,tg) if tg.min()<0 else None
        if te: te.data.materials.append(mat('zuby',lin('fbfaf6'),.25,sss=.15,coat=.4))
        ty=MY-.105-p.jaw*.8
        to=mesh('jazyk',lambda P:el(P,(0,ty,.36),(.13,.045,.13)),(-.2,ty-.12,.18),(.2,ty+.12,.55),.010,2); to.data.materials.append(mat('jazyk',lin('d9706c'),.35,sss=.5,coat=.3))
    if 'vlasy' in bpy.data.objects: return
    # krátký sestřih kolem hlavy
    def shell(P):
        s=skull(P)-.036*np.clip((P[1]-.05)/.45,0,1)+.012; return smax(s,side(P)+.008,.02)
    # horní vlasy: hladký objem s obrysem podle předlohy a vyrytými prameny
    top=Pc([-.675,-.65,-.60,-.51,-.40,-.20,0,.20,.38,.50,.565,.605],[.62,.74,.85,.955,1.035,1.05,1.02,.965,.89,.80,.72,.62])
    rng=np.random.default_rng(7); w=rng.uniform(.6,1.7,12); cut=np.concatenate([[0],np.cumsum(w)]); cut=-1.05+2.6*cut/cut[-1]; tone=rng.uniform(.82,1.22,40)
    def flow(P):
        x,y,z=P; dy=y-.66; k=.55+1.5*np.clip((-.15-x)/.45,0,1)**1.3+.55*np.clip((x-.05)/.45,0,1); return x+k*dy-.28*np.clip(.35-z,0,1)*.6+.018*np.sin(y*13+x*5)
    def locks(P):
        q=flow(P); i=np.clip(np.searchsorted(cut,q)-1,0,len(cut)-2); u=np.clip((q-cut[i])/(cut[i+1]-cut[i]),0,1); wd=cut[i+1]-cut[i]
        return i,u,(np.sqrt(np.clip(u,0,1))*(1-u)**.55*1.45)*np.clip(wd/.21,.55,1.15)
    def body(P):
        x,y,z=P; xc=np.clip(x,-.675,.605); t=top(xc); lo=.606-.24*np.maximum(0,np.abs(x)-.44)**1.1; lo=np.minimum(lo,t-.03); m=(t+lo)/2; h=(t-lo)/2+.004
        dz=np.where(z>-.02,.655,.62)*np.sqrt(np.maximum(.03,1-(np.abs(x+.03)/.70)**2.6)); lean=m+.05*z
        f=(np.abs(y-lean)/h)**2.3+(np.abs(z+.02)/dz)**2.6; d=(f**(1/2.4)-1)*np.minimum(h,dz)*.8; d=smax(d,np.maximum(x-.600,-.668-x),.10)
        i,u,b=locks(P); fine=.0012*np.sin(flow(P)*150+3*np.sin(y*7))
        edge=np.clip((y-lo)/.10,0,1); return d+.030*(.55-b)*(.25+.75*edge)+fine*edge
    def haircol(v):
        i,u,b=locks(v); q=flow(v); c=hairc[None]*tone[i][:,None]*(.55+.62*np.clip(b,0,1))[:,None]; st=np.clip(np.sin(q*38+i*2.1)-.72,0,1)/.28*np.clip(b-.35,0,1); st=st[:,None]*.45
        return c*(1-st)+lin('7a5637')*st
    h=mesh('vlasy',body,(-.80,.38,-.72),(.72,1.16,.76),RES*.8,5,haircol); hm=mat('vlasy',rough=.56,spec=.22,attr=True); h.data.materials.append(hm)
    sh=mesh('sestrih',shell,(-.72,-.30,-.70),(.72,.95,.66),RES,3); sh.data.materials.append(mat('sestrih',hairc*.62,.65,spec=.25))
    return
def studio(p,size,samples,path):
    sc=bpy.context.scene; first='hlava' not in bpy.data.objects
    if first: root=bpy.data.objects.new('hlava',None); bpy.context.collection.objects.link(root)
    root=bpy.data.objects['hlava']
    for o in bpy.data.objects:
        if o.type=='MESH': o.parent=root
    root.rotation_euler=(p.pitch,p.roll,p.yaw); root.location=(p.dx,0,p.dy)
    if first:
        def area(loc,size,power,col=(1,1,1)):
            l=bpy.data.lights.new('l','AREA'); l.size=size; l.energy=power; l.color=col; o=bpy.data.objects.new('l',l); o.location=loc; o.rotation_euler=(Vector((0,0,.05))-Vector(loc)).to_track_quat('-Z','Y').to_euler(); bpy.context.collection.objects.link(o)
        area((-1.2,-3.6,3.2),2.0,186,(1,.97,.93)); area((2.8,-3.0,.8),3.0,20,(1,.95,.90)); area((-2.6,1.8,1.6),1.6,24,(1,.95,.88)); area((2.6,2.0,1.8),1.6,24,(1,.95,.88)); area((0,-3.5,-2.4),3.0,8,(1,.90,.84))
        sc.world=bpy.data.worlds.new('w'); bg=sc.world.node_tree.nodes['Background']; bg.inputs[0].default_value=(1,1,1,1); bg.inputs[1].default_value=.27
        cam=bpy.data.cameras.new('c'); c=bpy.data.objects.new('c',cam); c.location=(0,-6.2,.14); c.rotation_euler=(math.pi/2,0,0); cam.sensor_width=36; cam.lens=36*6.2/2.24; bpy.context.collection.objects.link(c); sc.camera=c
        sc.render.engine='CYCLES'; sc.cycles.samples=samples; sc.cycles.use_denoising=True; sc.cycles.device='CPU'; sc.cycles.max_bounces=5; sc.render.film_transparent=True; sc.render.resolution_x=sc.render.resolution_y=size; sc.view_settings.view_transform='Standard'; sc.render.use_persistent_data=False
    sc.render.filepath=path; bpy.ops.render.render(write_still=True)
RES=.008
