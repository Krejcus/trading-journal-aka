# Základ: tvary ze vzdálenostních polí, síť a materiály pro Blender.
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
def grid(lo,hi,h): 
    ax=[np.arange(lo[i],hi[i]+h,h,dtype=np.float32) for i in range(3)]; return np.meshgrid(*ax,indexing='ij')
def fast(m,v,t):
    n=len(t); m.vertices.add(len(v)); m.vertices.foreach_set('co',np.column_stack([v[:,0],-v[:,2],v[:,1]]).astype(np.float32).ravel()); m.loops.add(n*3); m.loops.foreach_set('vertex_index',t.astype(np.int32).ravel()); m.polygons.add(n); m.polygons.foreach_set('loop_start',np.arange(0,n*3,3,dtype=np.int32)); m.polygons.foreach_set('loop_total',np.full(n,3,dtype=np.int32)); m.update(calc_edges=True); m.shade_smooth()
def lin(h): c=[int(h[i:i+2],16)/255 for i in (0,2,4)]; return np.array([(x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4) for x in c])
def mat(name,col=None,rough=.5,sss=0.,coat=0.,spec=.5,attr=False,rad=(1,.35,.18),scale=.09):
    m=bpy.data.materials.new(name); n=m.node_tree.nodes; b=n['Principled BSDF']
    if attr: a=n.new('ShaderNodeVertexColor'); a.layer_name='Col'; m.node_tree.links.new(a.outputs['Color'],b.inputs['Base Color'])
    else: b.inputs['Base Color'].default_value=(*col,1)
    b.inputs['Roughness'].default_value=rough; b.inputs['Subsurface Weight'].default_value=sss; b.inputs['Subsurface Radius'].default_value=rad; b.inputs['Subsurface Scale'].default_value=scale; b.inputs['Coat Weight'].default_value=coat; b.inputs['Coat Roughness'].default_value=.08; b.inputs['Specular IOR Level'].default_value=spec
    return m
