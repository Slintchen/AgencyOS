"""Original engraved ornaments, drawn line by line."""
import math,random,sys,os
out=sys.argv[1];f1=lambda v:("%.1f"%v).rstrip("0").rstrip(".")
def w(n,s):
    open(f"{out}/{n}","w",encoding="utf-8",newline="\n").write(s+"\n");print(n,len(s)//1024,"KB")
# ---- art deco frame, 9-slice of 60: stepped corners, double rule
def frame(name,c,c2):
    k=f'<path d="M3 34V25H10V18H18V10H25V3H34"/><path d="M8 40V29H14V22H22V14H29V8H40" stroke="{c2}" stroke-width="1"/>'
    g=f'<g id="k">{k}</g><use href="#k" transform="matrix(-1 0 0 1 180 0)"/><use href="#k" transform="matrix(1 0 0 -1 0 180)"/><use href="#k" transform="rotate(180 90 90)"/>'
    r=f'<path d="M34 3H146M34 177H146M3 34V146M177 34V146"/><path stroke="{c2}" stroke-width="1" d="M40 8H140M40 172H140M8 40V140M172 40V140"/>'
    w(name,f'<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180" fill="none" stroke="{c}" stroke-width="2">{g}{r}</svg>')
frame("deco-frame-ink.svg","#302b24","#8a7a5c");frame("deco-frame-brass.svg","#a18b57","#6b5c3a")
# ---- sunburst rule
def rule(name,c):
    rays="".join(f"M{f1(120+9*math.cos(a))} {f1(26-9*math.sin(a))}L{f1(120+(24 if i%2 else 20)*math.cos(a))} {f1(26-(24 if i%2 else 20)*math.sin(a))}" for i in range(1,12) for a in[math.pi*i/12])
    w(name,f'<svg xmlns="http://www.w3.org/2000/svg" width="240" height="32" viewBox="0 0 240 32" fill="none" stroke="{c}"><path d="{rays}" stroke-width="1.3"/><path d="M112 26a8 8 0 0 1 16 0Z" fill="{c}" stroke="none"/><path d="M0 26H92M148 26H240" stroke-width="1.6"/><path d="M24 30H92M148 30H216" stroke-width=".8"/><path d="m96 26 4-4 4 4-4 4zM136 26l4-4 4 4-4 4z" fill="{c}" stroke="none"/></svg>')
rule("sunburst-ink.svg","#302b24");rule("sunburst-brass.svg","#a18b57")
