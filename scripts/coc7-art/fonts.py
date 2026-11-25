import sys,os,re,io,json
from fontTools import subset
from fontTools.ttLib import TTFont
S,REPO=sys.argv[1:3];OUT=REPO+"/apps/web/public/fonts"
def ucs(t):return {ord(c) for c in t}
lvl1=[bytes([a,b]).decode("gb2312") for a in range(0xB0,0xD8) for b in range(0xA1,0xFF) if not(a==0xD7 and b>0xF9)]
lvl2=[bytes([a,b]).decode("gb2312") for a in range(0xD8,0xF8) for b in range(0xA1,0xFF)]
# characters the CoC7 interface and data really use
used={}
for base in("apps/web/src/coc7","apps/server/src/coc7","knowledge-base/coc7"):
    for d,_,fs in os.walk(REPO+"/"+base):
        for f in fs:
            if f.endswith((".tsx",".ts",".json",".md")):
                for c in open(d+"/"+f,encoding="utf-8",errors="ignore").read():
                    if "\u3400"<=c<="\u9fff":used[c]=used.get(c,0)+(5 if base.startswith("apps/web") else 1)
punct=set("　、。·ˉˇ¨〃々—～‖…‘’“”〔〕〈〉《》「」『』【】±×÷∶∧∨∑∏∪∩∈∷√⊥∥∠⌒⊙∫∮≡≌≈∽∝≠≤≥∞∵∴♂♀°′″℃＄¤￠￡‰§№☆★○●◎◇◆□■△▲※→←↑↓〓！＂＃％＆＇（）＊＋，－．／：；＜＝＞？＠［＼］＾＿｀｛｜｝～①②③④⑤⑥⑦⑧⑨⑩")
latin=set(range(0x20,0x17f))|ucs("–—‘’“”•…′″€™−×")
hot=[c for c,_ in sorted(used.items(),key=lambda x:-x[1])]
slices=[("00",latin|ucs(punct))]
seen=set()
def add(chars,n):
    cs=[c for c in chars if c not in seen]
    for i in range(0,len(cs),n):
        part=cs[i:i+n];seen.update(part);slices.append((f"{len(slices):02d}",ucs(part)))
add(hot[:600],600);add(hot[600:],700);add(lvl1,700);add(lvl2,900)
src=S+"/fonts/NotoSerifSC.ttf"
have=set(TTFont(src,lazy=True).getBestCmap())
os.makedirs(OUT+"/noto-serif-sc",exist_ok=True)
from fontTools.varLib import instancer
css=[]
base=TTFont(src);print(base["fvar"].axes[0].minValue,base["fvar"].axes[0].maxValue)
lim=instancer.instantiateVariableFont(base,{"wght":(400,400,700)});lim.save(S+"/noto47.ttf")
tot=0
for n,u in slices:
    u=sorted(u&have)
    if not u:continue
    o=subset.Options();o.flavor="woff2";o.layout_features=["kern","liga","palt","vert","tnum","lnum"];o.name_IDs=["*"];o.notdef_outline=True
    f=TTFont(S+"/noto47.ttf");s=subset.Subsetter(o);s.populate(unicodes=u);s.subset(f)
    p=f"{OUT}/noto-serif-sc/noto-serif-sc-{n}.woff2";f.flavor="woff2";f.save(p);sz=os.path.getsize(p);tot+=sz
    r=[];a=b=u[0]
    for x in u[1:]+[None]:
        if x is not None and x==b+1:b=x;continue
        r.append(f"U+{a:X}" if a==b else f"U+{a:X}-{b:X}");a=b=x
    css.append((n,len(u),sz,", ".join(r)));print(n,len(u),sz//1024)
print("total",tot//1024)
json.dump(css,open(S+"/noto_slices.json","w"))
os.makedirs(OUT+"/im-fell-english",exist_ok=True);os.makedirs(OUT+"/special-elite",exist_ok=True)
for a,b in(("IMFeENrm28P","im-fell-english/im-fell-english"),("IMFeENit28P","im-fell-english/im-fell-english-italic"),("SpecialElite-Regular","special-elite/special-elite")):
    f=TTFont(f"{S}/fonts/{a}.ttf");f.flavor="woff2";f.save(f"{OUT}/{b}.woff2");print(b,os.path.getsize(f"{OUT}/{b}.woff2")//1024)
import shutil
for a,b in(("OFL-noto.txt","noto-serif-sc/OFL.txt"),("OFL-fell.txt","im-fell-english/OFL.txt"),("LICENSE-elite.txt","special-elite/LICENSE.txt")):shutil.copy(f"{S}/fonts/{a}",f"{OUT}/{b}")
