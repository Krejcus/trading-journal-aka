/**
 * Hlava mentora ve stylu Memoji, vymodelovaná vzorcem (bez obrázků a knihoven).
 * `E` = úsměv, zlost v obočí, zvednuté obočí, otevření očí. `F` = pusa, nesouměrnost, smějící se oči, vrtění hlavou.
 * `W` = ruka (0 mává, 1 u brady, 2 palec, 3 ukazuje, 4 stop), `V` = jak moc je vidět, `L` = kam se dívá, `T` = čas, `D` = tmavý režim.
 */
export const FACE = `precision highp float;uniform vec2 R,L;uniform float T,V,W,D;uniform vec4 E,F;
#define PI 3.14159265
float M,BL,GR;mat3 H;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float el(vec3 p,vec3 r){float a=length(p/r),b=length(p/(r*r));return a*(a-1.)/max(b,1e-4);}
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float smax(float a,float b,float k){return -smin(-a,-b,k);}
float cap(vec3 p,vec3 a,vec3 b,float r){vec3 q=p-a,c=b-a;return length(q-c*clamp(dot(q,c)/dot(c,c),0.,1.))-r;}
void put(inout float d,float x,float m){if(x<d){d=x;M=m;}}
/* E: usmev, naklon oboci (1 = zlobi se), zvednute oboci, otevreni oci; F: pusa, nesoumernost, smejici se oci, vrteni hlavou */
float ridge(vec3 p){float f=(p.x*.86+p.y*.55+p.z*.22)*17.+.9*sin(p.y*4.+p.x*3.);return abs(sin(f*.5))*.7+.3*abs(sin(f*1.13+1.));}
float hair(vec3 p){
vec2 fo=abs(p.xy-vec2(0.,-.02))-vec2(.535-.04*p.y,.655)+.27;float op=max(length(max(fo,0.))+min(max(fo.x,fo.y),0.)-.27,.02-p.z);
float s=smax(el(p-vec3(0.,.14,-.06),vec3(.645,.70,.645)),-op,.03);
s=smax(s,-.13+.55*max(p.z,-.1)-p.y,.04);
vec3 q=p-vec3(-.02,.735,.10);q.y+=.17*q.x;q.y-=.10*q.z;q.x+=.10*q.y;
float t=el(q,vec3(.635,.275,.55));t=smin(t,el(p-vec3(-.37,.80,.22),vec3(.25,.20,.32)),.14);
t=smax(t,.575+.05*p.x-p.y-.25*max(0.,.3-p.z),.07);
t+=.052*(1.-ridge(p))-.020;return smin(s,t*.75,.11);}
float map(vec3 p){M=1.;vec3 a=vec3(abs(p.x),p.yz);float sd=p.x>0.?1.:-1.;
float d=smin(el(p-vec3(0.,.15,-.01),vec3(.605,.64,.60)),el(p-vec3(0.,-.12,.01),vec3(.595,.50,.57)),.25);
d=smin(d,el(p-vec3(0.,-.40,.10),vec3(.36,.345,.41)),.34);
float ear=el(a-vec3(.635,-.10,-.04),vec3(.095,.185,.085));ear=smax(ear,-el(a-vec3(.675,-.09,.045),vec3(.05,.115,.06)),.03);d=smin(d,ear,.04);
d=smax(d,-el(a-vec3(.285,.045,.62),vec3(.20,.13,.105)),.10);
d=smin(d,el(p-vec3(0.,-.215,.625),vec3(.108,.092,.105)),.075);
vec3 e=a-vec3(.285,.02,.462);e.z+=.42*e.x;
put(d,el(e,vec3(.176,.156,.095)),2.);
float sl=E.y*.34+.10,op=.092*E.w+.012;float ly=mix(op,-.115,BL)+sl*e.x*(1.-BL)-.02*E.y;
float lid=smax(el(e,vec3(.188,.166,.112)),ly-e.y,.010);put(d,lid,e.y-ly<.017&&e.z>.0?3.:1.);
float lo=smax(el(e,vec3(.186,.164,.110)),e.y+.108-.085*F.z-.05*BL-.10*e.x*e.x,.010);put(d,lo,1.);
vec3 b=a-vec3(.285,.178+.075*E.z+.085*F.y*sd,.520);b.z+=.42*b.x;b.xy*=rot(-.30*E.y);b.y+=.9*b.x*b.x*(b.x>0.?1.6:.5);
vec3 bb=abs(b)-vec3(.130,.012,.012);put(d,length(max(bb,0.))+min(max(bb.x,max(bb.y,bb.z)),0.)-.030,4.);
put(d,hair(p),5.);return d;}
float fist(vec3 q){float d=el(q,vec3(.165,.135,.12));for(int i=0;i<4;i++){float f=float(i);d=smin(d,cap(q,vec3(-.115+f*.076,-.045,.075),vec3(-.115+f*.076,.055,.085),.044),.014);}return d;}
float hand(vec3 p){if(V<.02)return 9.;float o=1.25*(1.-V),d;
if(W<.5||(W>3.5&&W<4.5)){float st=step(3.5,W);vec3 q=p-vec3(mix(.74,.66,st),mix(-.62,-.52,st)-o,mix(.60,.85,st));q.xy*=rot(mix(.20+.38*sin(T*10.),.04+.03*sin(T*3.),st));q.y-=.08;
d=el(q,vec3(.155,.165,.078));for(int i=0;i<4;i++){float f=float(i)-1.5;d=smin(d,cap(q,vec3(f*.075,.08,0.),vec3(f*mix(.115,.088,st),.34-.022*f*f,0.),.044),.03);}
return smin(d,cap(q,vec3(-.09,-.05,.02),vec3(-.235,.09,.04),.046),.05);}
if(W<1.5){vec3 q=p-vec3(.21,-.80-o,.64);q.xy*=rot(-.28);d=fist(q);return smin(d,cap(q,vec3(.125,-.01,.02),vec3(.17,.30,.0),.047),.04);}
if(W<2.5){vec3 q=p-vec3(.72,-.66-o+.03*sin(T*7.)*V,.62);q.xy*=rot(.12);d=el(q,vec3(.155,.165,.12));for(int i=0;i<4;i++){float f=float(i);d=smin(d,cap(q,vec3(-.055,-.115+f*.074,.085),vec3(.075,-.115+f*.074,.090),.041),.014);}
return smin(d,cap(q,vec3(-.03,.11,.02),vec3(-.055,.33,.0),.052),.05);}
vec3 q=p-vec3(-.60+.04*sin(T*5.),-.68-o,.66);q.xy*=rot(-.18);d=el(q,vec3(.15,.145,.12));for(int i=0;i<3;i++){float f=float(i);d=smin(d,cap(q,vec3(-.075,-.10+f*.076,.080),vec3(.055,-.10+f*.076,.088),.041),.014);}
d=smin(d,cap(q,vec3(-.03,.115,.03),vec3(-.36,.135,.03),.046),.03);return smin(d,cap(q,vec3(.05,.08,.09),vec3(-.07,.165,.10),.044),.02);}
float all_(vec3 p){float h=hand(p),d=map(H*p);if(h<d){d=h;M=7.;}return d;}
vec3 nor(vec3 p){vec2 e=vec2(.0025,-.0025);return normalize(e.xyy*all_(p+e.xyy)+e.yyx*all_(p+e.yyx)+e.yxy*all_(p+e.yxy)+e.xxx*all_(p+e.xxx));}
vec4 scene(vec2 u){
float bt=fract(T*.23);BL=smoothstep(0.,.018,bt)*smoothstep(.05,.028,bt);
float ya=L.x*.42+.04*sin(T*.7)+.24*F.w*sin(T*5.5),pi=-L.y*.24+.025*sin(T*1.1)+.03*F.x*sin(T*7.)+(E.x>.8?.06*sin(T*6.):0.)*V,ro=.03*sin(T*.9)+.13*F.y;
float cy=cos(ya),sy=sin(ya),cx=cos(pi),sx=sin(pi),cz=cos(ro),sz=sin(ro);
H=mat3(cz,sz,0.,-sz,cz,0.,0.,0.,1.)*mat3(1.,0.,0.,0.,cx,-sx,0.,sx,cx)*mat3(cy,0.,sy,0.,1.,0.,-sy,0.,cy);
float side=W>2.5&&W<3.5?-1.:(W>.5&&W<1.5?0.:1.);
vec3 o=vec3(.10*V*side,(W>.5&&W<1.5?.13-.13*V:.13-.09*V)+.012*sin(T*1.6),5.),rd=normalize(vec3(u*(1.07+.10*V),-5.));float t=3.6,d,near=9.;vec3 p;
for(int i=0;i<100;i++){p=o+rd*t;d=all_(p);near=min(near,d);if(d<.0004||t>6.2)break;t+=d*.80;}
float al=smoothstep(4./R.y,0.,near);if(al<=0.)return vec4(0.);
all_(p);float m=M;vec3 n=nor(p),q=H*p,c;float gl=.08,sp=22.,isS=(m<1.5||m>6.5)?1.:0.;
vec3 skin=vec3(.950,.785,.670),hc=vec3(.275,.205,.155);vec2 k=vec2(abs(q.x),q.y);
if(isS>.5){c=skin;if(m<1.5){
c=mix(c,skin*vec3(1.02,.80,.75),.28*smoothstep(.20,0.,length((k-vec2(.33,-.24))*vec2(1.,1.2)))*step(0.,q.z));
c=mix(c,skin*vec3(.80,.66,.56),.55*smoothstep(.17,.03,length((k-vec2(.125,.05))*vec2(1.,.7)))*step(.2,q.z));
float A=F.y*.35;vec2 w=q.xy-vec2(.035*F.y,-.435);w.y-=A*w.x;float WW=.185+.028*max(E.x,0.)-.05*step(.5,F.y)*F.y,x=w.x/WW,x2=x*x,cu=.062*E.x,op=.014+F.x;
float top=cu*x2+.012*(1.-x2)*smoothstep(.03,.06,op),bo=cu*x2-op*sqrt(max(0.,1.-x2)),in_=step(x2,1.)*smoothstep(-.004,.004,top-w.y)*smoothstep(-.004,.004,w.y-bo);
float lip=step(x2,1.3)*smoothstep(.034,.022,max(w.y-top-.002,bo-w.y-.010))*smoothstep(1.3,.9,x2);
if(q.z>.2){c=mix(c,skin*vec3(.86,.64,.58),lip*.50);vec3 inn=mix(vec3(.16,.05,.05),vec3(.86,.42,.40),smoothstep(.02,-.02,length((w-vec2(0.,bo+.002))*vec2(.7,1.))-.055));inn=mix(inn,vec3(.97,.96,.94),smoothstep(.04,.06,op)*smoothstep(0.,.008,w.y-(top-.040)));c=mix(c,op<.036?skin*vec3(.42,.24,.20):inn,in_);}
float fade=smoothstep(.62,.70,length(q.xz*vec2(1.,.9)))*0.;c=mix(c,hc,fade);}}
else if(m<2.5){vec3 e=vec3(k,q.z)-vec3(.285,.02,.462);float s=sign(q.x);e.x*=s;vec2 g=vec2(L.x*.045-.012*s,L.y*.040-.004);float r=length(e.xy-g)/.104;
c=vec3(.97,.97,.98);vec3 ir=mix(vec3(.62,.47,.30),vec3(.27,.19,.10),smoothstep(-.06,.05,e.y-g.y));c=mix(c,vec3(.13,.09,.06),smoothstep(1.03,.98,r));c=mix(c,ir,smoothstep(.92,.82,r));c=mix(c,vec3(.015),smoothstep(.62,.57,r));
c*=mix(.70,1.,smoothstep(.10,.03,e.y));c=mix(c,vec3(1.),smoothstep(.026,.020,length(e.xy-g-vec2(-.036,.040))));gl=0.;}
else if(m<3.5){c=vec3(.05,.035,.03);gl=.03;}
else if(m<4.5){c=vec3(.300,.230,.180);gl=.03;}
else{float up=smoothstep(.40,.58,q.y);c=mix(mix(skin*.42,hc*.80,smoothstep(-.12,.30,q.y)),hc*mix(.62,1.22,ridge(q)),up);c=mix(c,vec3(.47,.31,.20),up*.45*smoothstep(.90,.99,ridge(q)));gl=.13*up+.03;sp=9.;}
vec3 l=normalize(vec3(-.30,.80,.80));float dl=dot(n,l),df=smoothstep(-.45,1.,dl),ao=1.;
for(int i=1;i<4;i++){float s=.055*float(i);ao-=(s-all_(p+n*s))*(1.6/float(i));}ao=clamp(ao,.35,1.);
float sh=1.,ts=.05;for(int i=0;i<9;i++){float s=all_(p+l*ts);sh=min(sh,6.*s/ts);ts+=clamp(s,.03,.12);if(sh<.02)break;}sh=mix(.72,1.,clamp(sh,0.,1.));
if(m>1.5&&m<2.5)c*=mix(.92,1.05,df)*mix(.80,1.,ao);else c*=(.57+.46*df*sh)*mix(.58,1.,ao);
if(isS>.5){float edge=smoothstep(.0,.75,n.z)*mix(.55,1.,df*sh);c*=mix(vec3(.80,.62,.48),vec3(1.),edge);}
c+=gl*pow(max(dot(n,normalize(l+vec3(0.,0.,1.))),0.),sp)*sh;
float fr=pow(1.-clamp(n.z,0.,1.),3.);c+=fr*mix(.05,.22,D)*max(0.,.35+n.x*.65)*ao*vec3(1.,.93,.86);
return vec4(pow(clamp(c,0.,1.),vec3(.95)),al);}
void main(){vec2 u=(gl_FragCoord.xy*2.-R)/R.y;vec4 c=scene(u);gl_FragColor=vec4(clamp(c.rgb,0.,1.)*c.a,c.a);}`;
