"""Original procedural textures: plain parchment."""
import numpy as np,sys,os
from PIL import Image
out=sys.argv[1];rng=np.random.default_rng(1928)
def noise(n,beta,lo=0,hi=1e9,seed=None):
    r=np.random.default_rng(seed);f=np.fft.fftfreq(n)*n;fx,fy=np.meshgrid(f,f);k=np.hypot(fx,fy);k[0,0]=1
    a=np.where((k>=lo)&(k<=hi),k**(-beta/2),0);a[0,0]=0
    x=np.fft.ifft2(np.fft.fft2(r.standard_normal((n,n)))*a).real
    return x/x.std()
def hexc(h):return np.array([int(h[i:i+2],16) for i in(1,3,5)],float)
def lerp(stops,t):
    t=np.clip(t,0,1);xs=[s[0] for s in stops];cs=np.array([hexc(s[1]) for s in stops])
    return np.stack([np.interp(t,xs,cs[:,i]) for i in range(3)],-1)
def save(a,n,q=88):
    im=Image.fromarray(np.clip(a,0,255).astype(np.uint8));im.save(f"{out}/{n}",quality=q,method=6,alpha_quality=92);print(n,im.size,os.path.getsize(f"{out}/{n}")//1024,"KB")
# parchment tile
N=720
base=np.ones((N,N,3))*hexc("#e8dfc5")
big=noise(N,2.6,1,10,1);mid=noise(N,1.6,6,60,2);fine=noise(N,.3,60,360,3)
v=big*3+mid*2.1+fine*2
p=base+v[...,None]*np.array([1,.98,.86])
stain=np.clip(noise(N,3,1,7,4)-.9,0,2)
p-=stain[...,None]*np.array([5,7,12])
# fibres
fib=np.zeros((N,N))
for _ in range(900):
    x,y=rng.uniform(0,N,2);a=rng.normal(0,.5)+(np.pi if rng.random()<.5 else 0);L=int(rng.uniform(8,38));c=rng.normal(0,.03);s=rng.choice([-1,1])*rng.uniform(1.5,5)
    for _i in range(L):
        fib[int(y)%N,int(x)%N]+=s;x+=np.cos(a);y+=np.sin(a);a+=c
p+=fib[...,None]*.8
# foxing
yy,xx=np.mgrid[0:N,0:N]
for _ in range(34):
    x,y=rng.uniform(0,N,2);r=rng.uniform(1.2,5);dx=np.minimum(abs(xx-x),N-abs(xx-x));dy=np.minimum(abs(yy-y),N-abs(yy-y))
    p-=(np.exp(-(dx**2+dy**2)/(2*r*r))*rng.uniform(5,17))[...,None]*np.array([.6,.85,1.2])
save(p,"parchment.webp",94)
