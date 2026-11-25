"""Cut the art reference (1888 x 1312) into stretchable layers.

    python reference.py <reference.jpg> <plain parchment.webp> <output folder>

What the interface printed over the painting is left out or repaired from its surroundings.
"""
import sys,os,numpy as np,cv2
from PIL import Image
src,plain,out=sys.argv[1:4]
A=np.array(Image.open(src).convert("RGB")).astype(np.float32)
lumOf=lambda x:x@np.array([.299,.587,.114],np.float32)
smooth=lambda x,s:cv2.GaussianBlur(x,(0,0),s)
clip=lambda x:np.clip(x,0,1)
def save(img,n,q=88):
    a=np.dstack([np.clip(img[...,:3],0,255),clip(img[...,3])*255]).round().astype(np.uint8)
    Image.fromarray(a).save(f"{out}/{n}",quality=q,method=6,alpha_quality=95);print(n,a.shape[1],a.shape[0],os.path.getsize(f"{out}/{n}")//1024,"KB")
def ramp(n,axis):
    t=np.arange(n)/(n-1);t=(t*t*(3-2*t)).astype(np.float32);return t.reshape((1,n,1) if axis==1 else (n,1,1))
def pre(a):a=a.copy();a[...,:3]*=a[...,3:];return a
def unpre(a):a=a.copy();a[...,:3]/=np.maximum(a[...,3:],1e-3);return a
def mix(a,b,t):return unpre(pre(a)*(1-t)+pre(b)*t)
def tile(strip,ov,axis,at=0):
    """Repeat along axis: cross-fade the end into the start, then begin the repeat at a plain spot."""
    s=np.moveaxis(pre(strip),axis,0);n=len(s)-ov;t=ramp(ov,0);q=s[:n].copy();q[:ov]=s[:ov]*t+s[n:]*(1-t)
    return np.roll(np.moveaxis(unpre(q),0,axis),-at,axis)
def fit(s,n,axis):return cv2.resize(s,(n,s.shape[0]) if axis==1 else (s.shape[1],n),interpolation=cv2.INTER_AREA)
def nine(name,tl,t,tr,l,r,bl,b,br,kx=40,ky=40,depth=None,depthr=None):
    """Assemble, with the corners running into the ends of the repeating edges."""
    tw=max(t.shape[1],b.shape[1]);th=max(l.shape[0],r.shape[0]);t,b,l,r=fit(t,tw,1),fit(b,tw,1),fit(l,th,0),fit(r,th,0)
    tl,tr,bl,br=[c.copy() for c in(tl,tr,bl,br)]
    def near(c,bottom,depth=depth):
        d=depth or c.shape[0]+60;y=np.arange(c.shape[0]);y=y[::-1] if bottom else y;return clip((d-y)/40).astype(np.float32)[:,None,None]
    for c,e,lo in((tl,t,0),(bl,b,1)):k=min(kx,c.shape[1]-4);c[:,-k:]=mix(c[:,-k:],e[:,-k:],ramp(k,1)*near(c,lo,min(depth,66) if lo and depth else depth))
    for c,e,lo in((tr,t,0),(br,b,1)):k=min(kx,c.shape[1]-4);c[:,:k]=mix(c[:,:k],e[:,:k],(1-ramp(k,1))*near(c,lo,depthr))
    for c,e in((tl,l),(tr,r)):k=min(ky,c.shape[0]-4);c[-k:]=mix(c[-k:],e[-k:],ramp(k,0))
    for c,e in((bl,l),(br,r)):k=min(ky,c.shape[0]//4);c[:k]=mix(e[:k],c[:k],ramp(k,0))
    save(np.vstack([np.hstack([tl,t,tr]),np.hstack([l,np.zeros((th,tw,4),np.float32),r]),np.hstack([bl,b,br])]),name)
    print("  slice",tl.shape[0],tr.shape[1],bl.shape[0],tl.shape[1])
# ------------------------------------------------------------------ the sheet
X0,Y0=340,14;S=A[Y0:,X0:].copy();h,w=S.shape[:2];yy,xx=np.mgrid[0:h,0:w]
L=smooth(lumOf(S),.9);X,Y=xx+X0,yy+Y0
din=np.minimum.reduce([X-365,1850-X,Y-44,1300-Y]).astype(np.float32) # depth past the nominal rim
dark=(L<44).astype(np.uint8);dark[din>42]=0;dark[(Y>1180)&(1300-Y>27)&(X>440)&(X<1780)]=0
n,lab=cv2.connectedComponents(dark,connectivity=4)
bg=np.isin(lab,list(set(np.unique(np.concatenate([lab[0],lab[-1],lab[:,0],lab[:,-1]])))-{0}))
n,lab,st,_=cv2.connectedComponentsWithStats((~bg).astype(np.uint8),connectivity=4)
main=((lab==1+np.argmax(st[1:,4]))&(din>-6)).astype(np.uint8)
main=cv2.morphologyEx(cv2.morphologyEx(main,cv2.MORPH_OPEN,np.ones((3,3))),cv2.MORPH_CLOSE,np.ones((5,5)))
paper=smooth(main.astype(np.float32),.8)
shadow=.7*smooth(np.roll(main.astype(np.float32),(5,5),(0,1)),8)*(1-paper)*clip((w-1-xx)/16)*clip(xx/12)
sat=S.max(-1)-S.min(-1);salt=clip((lumOf(S)-92)/90)*(sat<46)*(1-smooth(paper,2))
def mirror_fill(img,x0,y0,x1,y1):
    o=img.copy()
    for y in range(y0,y1):
        t=(y-y0+.5)/(y1-y0);t=t*t*(3-2*t);dn=min(y1+int((y1-1-y)*.6),img.shape[0]-1)
        o[y,x0:x1]=img[max(2*y0-1-y,0),x0:x1]*(1-t)+img[dn,x0:x1]*t
    m=np.zeros(img.shape[:2],np.float32);m[y0+3:y1-3,x0+3:x1-3]=1;m=smooth(m,3)[...,None];return img*(1-m)+o*m
S=mirror_fill(S,1656-X0,96-Y0,1800-X0,150-Y0)
base=np.median(A[60:175,820:1180].reshape(-1,3),0);tone=base+np.array([7,8,8],np.float32)
med=cv2.medianBlur(S.round().astype(np.uint8),5).astype(np.float32)
stain=smooth(clip((np.abs(med-tone).max(-1)-15)/36),1.2)
deep=clip(1-(din-46)/24)                       # opaque through the rim, so no hole shows the plain paper
free=np.maximum.reduce([clip((179-Y)/34),clip((Y-1255)/10),clip((426-X)/16),clip((X-1784)/20)])
a=np.maximum(stain,deep)*paper*free
rim=np.dstack([S,a])
under=np.dstack([np.zeros_like(S),shadow]);F=unpre(pre(rim)+pre(under)*(1-a[...,None]))
so=np.dstack([S,salt]);F=unpre(pre(so)+pre(F)*(1-salt[...,None]))
def sheet(name,T,R,B,Lf):
    F=globals()["F"].copy();F[:T,Lf-20:Lf,3]*=1-ramp(20,1)[:,:,0]*clip((np.arange(T)-78)/22)[:,None]
    y0,y1=max(T,424),h-max(B,232)
    nine(name,F[:T,:Lf],tile(F[:T,800-X0:1575-X0],70,1,330),F[:T,-R:],tile(F[y0:y1,:Lf],60,0,640-Y0-y0),
         tile(F[y0:y1,-R:],60,0,690-Y0-y0),F[-B:,:Lf],tile(F[-B:,690-X0:1505-X0],70,1,400),F[-B:,-R:],44,52,84,190)
sheet("sheet-edge.webp",424,383,232,86)  # pages: the mouldy corners whole
sheet("leaf-edge.webp",165,383,56,86)    # dialogs: short corners
# ------------------------------------------------------------------ panels
inner=np.median(A[558:600,1500:1690].reshape(-1,3),0);print("panel",inner,"sheet",tone)
def panel(x0,y0,x1,y1,box):
    c=A[y0:y1,x0:x1];m=cv2.medianBlur(c.round().astype(np.uint8),3).astype(np.float32)
    yy,xx=np.mgrid[y0:y1,x0:x1];ins=(xx>=box[0])&(xx<=box[2])&(yy>=box[1])&(yy<=box[3])
    d=np.where(ins,np.abs(m-inner).max(-1),np.maximum(0,(lumOf(tone[None,None])-lumOf(m))-34))
    al=smooth(clip((d-10)/38),.6)
    k=np.minimum.reduce([xx-1409,1791-xx]);al*=clip(k/6)
    return np.dstack([c,al])
P1=(1424,219,1775,601);P2=(1424,631,1775,914);P3=(1424,942,1775,1400)
def cut(x0,y0,x1,y1,b):return panel(x0,y0,x1,y1,b)
def ruled(strip,axis,keep): # just the printed lines: the same all along
    q=np.repeat(np.median(strip,axis,keepdims=True),strip.shape[axis],axis).astype(np.float32);n=np.arange(strip.shape[1-axis]);m=((n>=keep[0])&(n<=keep[1]))*1.
    q[...,3]*=(m[:,None] if axis==1 else m[None]);return q
tl=cut(1409,930,1443,1020,P3);top=ruled(cut(1600,930,1690,1020,P3),1,(10,24));bot=ruled(cut(1560,861,1690,926,P2),1,(42,56))
lft=ruled(cut(1409,690,1443,850,P2),0,(9,24));rgt=ruled(cut(1690,300,1791,392,P1),0,(74,92))
nine("panel-edge.webp",tl,top,cut(1690,206,1791,296,P1),lft,rgt,cut(1409,547,1443,612,P1),bot,cut(1690,861,1791,926,P2),22,24)
nine("panel-edge-b.webp",tl,top,cut(1690,930,1791,1020,P3),lft,rgt,cut(1409,861,1443,926,P2),bot,cut(1690,547,1791,612,P1),22,24)
# the journal's frame
def frame(x0,y0,x1,y1):
    c=A[y0:y1,x0:x1];m=cv2.medianBlur(c.round().astype(np.uint8),3).astype(np.float32);yy,xx=np.mgrid[y0:y1,x0:x1]
    ins=(xx>433)&(xx<1389)&(yy>219)&(yy<1243);ref=np.median(A[1060:1070,460:800].reshape(-1,3),0)
    d=np.where(ins,np.abs(m-ref).max(-1)-12,lumOf(tone[None,None])-lumOf(m)-26);return np.dstack([c,smooth(clip(d/34),.6)])
x0,x1,y0,y1=416,1404,203,1260
nine("journal-edge.webp",frame(x0,y0,x0+32,y0+28),ruled(frame(700,y0,1180,y0+28),1,(6,17)),frame(x1-34,y0,x1,y0+28),ruled(frame(x0,1040,x0+32,1190),0,(8,18)),ruled(frame(x1-34,1040,x1,1130),0,(17,27)),
     frame(x0,y1-160,x0+32,y1),ruled(frame(620,y1-160,1280,y1),1,(139,154)),frame(x1-34,y1-160,x1,y1),12,24)
# ------------------------------------------------------------------ the scrap a check is written on
sx0,sy0,sx1,sy1=458,562,1198,800;c=A[sy0:sy1,sx0:sx1];hh,ww=c.shape[:2];y,x=np.mgrid[0:hh,0:ww]
d=np.minimum.reduce([x-(470-sx0),(1184-sx0)-x,y-(577-sy0),(785-sy0)-y]);g=np.full((hh,ww),cv2.GC_PR_FGD,np.uint8)
g[d>11]=cv2.GC_FGD;g[d<-6]=cv2.GC_BGD
cv2.grabCut(c.round().astype(np.uint8)[...,::-1].copy(),g,None,np.zeros((1,65)),np.zeros((1,65)),6,cv2.GC_INIT_WITH_MASK)
m=smooth(cv2.morphologyEx(np.isin(g,[1,3]).astype(np.uint8),cv2.MORPH_OPEN,np.ones((3,3))).astype(np.float32),.7)
cream=np.median(A[640:730,820:1080].reshape(-1,3),0);print("scrap",cream)
st=smooth(clip((np.abs(cv2.medianBlur(c.round().astype(np.uint8),3).astype(np.float32)-cream).max(-1)-9)/30),.8)
al=np.maximum(st,clip(1-(d-13)/8))*m
sh=.6*smooth(np.roll(m,(3,3),(0,1)),5)*(1-m)
K=np.dstack([c,al]);K=unpre(pre(K)+pre(np.dstack([np.zeros_like(c),sh]))*(1-al[...,None]))
f=np.maximum.reduce([clip((52-y)/10),clip((y-(hh-46))/10),clip((42-x)/6),clip((x-(ww-74))/12)]);K[...,3]*=f
t,r,b,l=52,76,46,42
nine("scrap-edge.webp",K[:t,:l],tile(K[:t,640-sx0:1120-sx0],50,1,60),K[:t,-r:],tile(K[t+12:170,:l],16,0),tile(K[t:-b,-r:],24,0),
     K[-b:,:l],tile(K[-b:,600-sx0:1120-sx0],50,1,200),K[-b:,-r:],26,16)
# ------------------------------------------------------------------ rust on a note
c=A[909:974,847:1359];b0=np.median(A[915:925,900:1300].reshape(-1,3),0);m=cv2.medianBlur(c.round().astype(np.uint8),3).astype(np.float32)
hh,ww=c.shape[:2];y,x=np.mgrid[0:hh,0:ww]
al=smooth(clip((np.abs(m-b0).max(-1)-12)/40),.6)*(lumOf(c)>70)
al*=np.maximum.reduce([clip((20-y)/6),clip((y-(hh-22))/5),clip((28-x)/6),clip((x-(ww-28))/6)]);N=np.dstack([c,al])
nine("note-rust.webp",N[:22,:30],tile(N[:22,60:460],30,1),N[:22,-30:],tile(N[22:42,:30],6,0),tile(N[22:42,-30:],6,0),N[-23:,:30],tile(N[-23:,60:460],30,1),N[-23:,-30:],8,6)
# ------------------------------------------------------------------ mould on the cover
C=A[:,:329].copy();brown=np.median(A[620:1000,60:270].reshape(-1,3),0);print("cover",brown)
def mould(y0,y1,lo,fade):
    c=C[y0:y1].copy();lu=lumOf(c);yy,xx=np.mgrid[y0:y1,0:329]
    line=cv2.dilate(((np.abs(xx-17)<=5)|(np.abs(xx-313)<=5)|(np.abs(yy-14)<=6)|(np.abs(yy-1294)<=6)).astype(np.uint8)*255,np.ones((1,1)))
    txt=((lu>96)&(xx>40)&(xx<200)).astype(np.uint8)*255;txt=cv2.dilate(txt,np.ones((9,9)))
    mk=np.maximum(line if False else 0*line,txt);c=cv2.inpaint(c.round().astype(np.uint8),mk,4,cv2.INPAINT_TELEA).astype(np.float32)
    med=cv2.medianBlur(c.round().astype(np.uint8),3).astype(np.float32)
    al=smooth(clip((np.abs(med-brown).max(-1)-lo)/13),1);al[mk>0]*=.3;al*=fade(yy,xx);return np.dstack([c,al])
save(mould(1040,1312,7,lambda y,x:clip((y-1040)/70)),"cover-foot.webp")
top=mould(0,230,7,lambda y,x:clip((230-y)/50)*(1-((x>92)&(x<np.where(y<122,222,264))&(y>44))*1.))
top[...,3]=np.where(True,top[...,3]*clip((np.abs(np.mgrid[0:230,0:329][1]-164)/100-.5)*2),0);save(top,"cover-head.webp")
# ------------------------------------------------------------------ plain paper and the wall, toned to match
def field(n,seed):
    r=np.random.default_rng(seed);f=np.fft.fftfreq(n)*n;fx,fy=np.meshgrid(f,f);kk=np.hypot(fx,fy);kk[0,0]=1
    def nz(b,lo,hi):
        g=np.where((kk>=lo)&(kk<=hi),kk**(-b/2),0);x=np.fft.ifft2(np.fft.fft2(r.standard_normal((n,n)))*g).real;return (x/x.std()).astype(np.float32)
    return nz
p=np.array(Image.open(plain).convert("RGB")).astype(np.float32);q=(p-p.reshape(-1,3).mean(0))*1.1+tone;nz=field(q.shape[0],5)
q+=(nz(2.4,1,8)*3.2)[...,None]*np.array([.7,1,1.15],np.float32)+(nz(2,2,14)*2)[...,None]*np.array([1,.9,.6],np.float32)
Image.fromarray(np.clip(q,0,255).astype(np.uint8)).save(out+"/parchment.webp",quality=92,method=6)
M=1024;nz=field(M,9);wl=np.ones((M,M,3),np.float32)*np.array([17,20,20],np.float32)
v=nz(2.2,1,40);g=clip((nz(2.6,1,10)-.15)/1.5);g2=clip((nz(1.5,10,120)*.6+nz(2.4,1,9)-.5)/1.4);c2=clip((nz(2.6,1,7)-.4)/1.6)
wl+=(v*3.2)[...,None]*np.array([.8,1,1.05],np.float32);wl+=(c2*13)[...,None]*np.array([.7,.95,1.0],np.float32);wl+=(g*g2*46)[...,None]*np.array([.8,1,.62],np.float32);wl+=(nz(.4,60,500)*1.6)[...,None]
cl=clip((nz(2.8,2,12)-1.25)/1.2);sp=(np.random.default_rng(3).random((M,M))<.06*cl).astype(np.float32);sz=smooth(sp,.7)*2.2+smooth((np.random.default_rng(4).random((M,M))<.006*cl).astype(np.float32),1.5)*7
wl+=clip(sz)[...,None]*np.array([150,156,158],np.float32)
Image.fromarray(np.clip(wl,0,255).astype(np.uint8)).save(out+"/wall.webp",quality=84,method=6);print("wall",os.path.getsize(out+"/wall.webp")//1024)
