import json, math
d=json.load(open('/home/claude/threat-city-africa/web/public/geo/africa.json'))
f=[f for f in d['features'] if f['properties']['iso2']=='ZA'][0]
outer, hole = f['geometry']['coordinates'][0]
def proj(pts, box):
    # equirectangular with cos(lat) correction, fit into box (x,y,w,h)
    k=math.cos(math.radians(29))
    xs=[p[0]*k for p in outer]; ys=[-p[1] for p in outer]
    mnx,mxx,mny,mxy=min(xs),max(xs),min(ys),max(ys)
    x,y,w,h=box; s=min(w/(mxx-mnx), h/(mxy-mny))
    ox=x+(w-(mxx-mnx)*s)/2; oy=y+(h-(mxy-mny)*s)/2
    return [(ox+(p[0]*k-mnx)*s, oy+(-p[1]-mny)*s) for p in pts]
def path(pts): return "M"+" L".join(f"{a:.1f},{b:.1f}" for a,b in pts)+"Z"
def za(box): return path(proj(outer,box))+" "+path(proj(hole,box))

BG="#0d1210"; AMBER="#e9c46a"; GREEN="#3fb489"; CREAM="#f3efe6"; RED="#b8382a"; DEEP="#141b18"

# ---------- Concept 1: Nguni shield and crossed spear, sun rays behind ----------
def shield_mark(cx, cy, s, rays=True):
    # s = height of shield
    w=s*0.46; h=s
    top=cy-h/2; bot=cy+h/2
    sh=(f"M{cx},{top} C{cx+w*0.62},{top+h*0.18} {cx+w*0.62},{bot-h*0.18} {cx},{bot} "
        f"C{cx-w*0.62},{bot-h*0.18} {cx-w*0.62},{top+h*0.18} {cx},{top}Z")
    rays_svg="".join(
        f'<path d="M{cx},{cy} L{cx+math.cos(a-0.07)*s*0.66:.1f},{cy+math.sin(a-0.07)*s*0.66:.1f} L{cx+math.cos(a+0.07)*s*0.66:.1f},{cy+math.sin(a+0.07)*s*0.66:.1f}Z" fill="{AMBER}" opacity="{0.55 if i%2 else 0.25}"/>'
        for i,a in enumerate([k*math.pi/8 for k in range(16)]))
    # crossed spears (blade leaf shapes)
    def spear(ang):
        L=s*0.62
        dx,dy=math.cos(ang),math.sin(ang)
        x1,y1=cx-dx*L,cy-dy*L; x2,y2=cx+dx*L,cy+dy*L
        bl=s*0.2; bw=s*0.045
        bx,by=x2-dx*bl,y2-dy*bl
        nx,ny=-dy,dx
        blade=(f"M{x2:.1f},{y2:.1f} Q{bx+nx*bw*1.8+dx*bl*0.3:.1f},{by+ny*bw*1.8+dy*bl*0.3:.1f} {bx:.1f},{by:.1f} "
               f"Q{bx-nx*bw*1.8+dx*bl*0.3:.1f},{by-ny*bw*1.8+dy*bl*0.3:.1f} {x2:.1f},{y2:.1f}Z")
        return (f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{bx:.1f}" y2="{by:.1f}" stroke="{CREAM}" stroke-width="{s*0.028:.1f}" stroke-linecap="round"/>'
                f'<path d="{blade}" fill="{CREAM}"/>')
    # hide pattern: two-tone halves with spots, and the vertical stick
    clip=f'<clipPath id="sh{int(s)}"><path d="{sh}"/></clipPath>'
    spots="".join(f'<ellipse cx="{cx+ox*w:.1f}" cy="{cy+oy*h:.1f}" rx="{w*0.11:.1f}" ry="{h*0.05:.1f}" fill="{CREAM}"/>'
                  for ox,oy in [(-0.28,-0.22),(-0.3,0.12),(-0.18,0.32),(0.26,-0.1),(0.2,0.24),(0.3,0.05)])
    body=(f'<g clip-path="url(#sh{int(s)})"><rect x="{cx-w}" y="{top}" width="{w}" height="{h}" fill="{RED}"/>'
          f'<rect x="{cx}" y="{top}" width="{w}" height="{h}" fill="{DEEP}"/>{spots}'
          # data lines: small rows of dots like a city grid across the hide
          + "".join(f'<rect x="{cx-w*0.42:.1f}" y="{cy+h*(t/10):.1f}" width="{w*0.84:.1f}" height="{h*0.012:.1f}" fill="{AMBER}" opacity="0.35"/>' for t in (-3,-1,1,3))
          + '</g>')
    rays = rays_svg if rays else ''
    return (f'<defs>{clip}</defs>{rays}{spear(math.radians(-62))}{spear(math.radians(-118))}'
            f'<path d="{sh}" fill="none" stroke="{AMBER}" stroke-width="{s*0.035:.1f}"/>{body}'
            f'<path d="{sh}" fill="none" stroke="{AMBER}" stroke-width="{s*0.03:.1f}"/>'
            f'<line x1="{cx}" y1="{top-h*0.08}" x2="{cx}" y2="{bot+h*0.08}" stroke="{AMBER}" stroke-width="{s*0.04:.1f}" stroke-linecap="round"/>')

# ---------- Concept 2: South Africa outline with a live pulse on Johannesburg ----------
def za_mark(x,y,w,h, sw):
    pts=proj([(28.05,-26.2)],(x,y,w,h))[0]  # Johannesburg
    ct=proj([(18.42,-33.92)],(x,y,w,h))[0]  # Cape Town
    db=proj([(31.03,-29.86)],(x,y,w,h))[0]  # Durban
    return (f'<path d="{za((x,y,w,h))}" fill="{DEEP}" fill-rule="evenodd" stroke="{AMBER}" stroke-width="{sw}" stroke-linejoin="round"/>'
            f'<path d="M{ct[0]:.1f},{ct[1]:.1f} Q{(ct[0]+pts[0])/2:.1f},{pts[1]+h*0.05:.1f} {pts[0]:.1f},{pts[1]:.1f} Q{(pts[0]+db[0])/2+w*0.03:.1f},{(pts[1]+db[1])/2-h*0.05:.1f} {db[0]:.1f},{db[1]:.1f}" fill="none" stroke="{GREEN}" stroke-width="{sw*0.6}" stroke-dasharray="{sw*1.2} {sw*0.9}" opacity="0.9"/>'
            f'<circle cx="{pts[0]:.1f}" cy="{pts[1]:.1f}" r="{w*0.09:.1f}" fill="none" stroke="{AMBER}" stroke-width="{sw*0.6}" opacity="0.45"/>'
            f'<circle cx="{pts[0]:.1f}" cy="{pts[1]:.1f}" r="{w*0.045:.1f}" fill="{AMBER}"/>'
            f'<circle cx="{ct[0]:.1f}" cy="{ct[1]:.1f}" r="{w*0.025:.1f}" fill="{GREEN}"/>'
            f'<circle cx="{db[0]:.1f}" cy="{db[1]:.1f}" r="{w*0.025:.1f}" fill="{GREEN}"/>')
def za_tab(x,y,w,h):  # simplified, solid, for 16 to 32 px
    pts=proj([(28.05,-26.2)],(x,y,w,h))[0]
    return (f'<path d="{za((x,y,w,h))}" fill="{AMBER}" fill-rule="evenodd"/>'
            f'<circle cx="{pts[0]:.1f}" cy="{pts[1]:.1f}" r="{w*0.11:.1f}" fill="{BG}"/>'
            f'<circle cx="{pts[0]:.1f}" cy="{pts[1]:.1f}" r="{w*0.06:.1f}" fill="{GREEN}"/>')

# ---------- Concept 3: city skyline rising from a data signal, with a beadwork band ----------
def city_mark(cx, cy, s):
    # circle badge, skyline of bars (like a signal / bar chart), sun above, beadwork triangles band below
    r=s/2
    bars=[0.34,0.52,0.42,0.78,0.6,0.46,0.66,0.38]
    bw=s*0.075; gap=s*0.022; total=len(bars)*bw+(len(bars)-1)*gap
    x0=cx-total/2; base=cy+r*0.28
    out=[f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{DEEP}" stroke="{AMBER}" stroke-width="{s*0.04:.1f}"/>',
         f'<clipPath id="c{int(s)}"><circle cx="{cx}" cy="{cy}" r="{r-s*0.02}"/></clipPath><g clip-path="url(#c{int(s)})">',
         f'<circle cx="{cx-r*0.45:.1f}" cy="{cy-r*0.45:.1f}" r="{s*0.09:.1f}" fill="{AMBER}"/>']
    for i,b in enumerate(bars):
        hh=r*1.15*b; x=x0+i*(bw+gap)
        col = RED if i==3 else CREAM
        out.append(f'<rect x="{x:.1f}" y="{base-hh:.1f}" width="{bw:.1f}" height="{hh:.1f}" fill="{col}"/>')
        if i==3:  # the hit: a pulse ring at the top of the tallest tower
            out.append(f'<circle cx="{x+bw/2:.1f}" cy="{base-hh:.1f}" r="{s*0.06:.1f}" fill="none" stroke="{RED}" stroke-width="{s*0.018:.1f}"/>')
    # signal line running through the skyline
    pts=" ".join(f"{cx-r+(k/20)*2*r:.1f},{base+s*0.05 - (s*0.09 if k==11 else (s*0.03 if k in (10,12) else 0)):.1f}" for k in range(21))
    out.append(f'<polyline points="{pts}" fill="none" stroke="{GREEN}" stroke-width="{s*0.025:.1f}" stroke-linejoin="round"/>')
    # beadwork band: triangles in amber, green, cream
    tri=s*0.12; y=base+s*0.12; cols=[AMBER,GREEN,CREAM]
    k=0; x=cx-r
    while x<cx+r:
        out.append(f'<path d="M{x:.1f},{y+tri:.1f} L{x+tri/2:.1f},{y:.1f} L{x+tri:.1f},{y+tri:.1f}Z" fill="{cols[k%3]}"/>')
        x+=tri; k+=1
    out.append(f'<rect x="{cx-r}" y="{y+tri}" width="{s}" height="{s}" fill="{AMBER}" opacity="0.18"/>')
    out.append('</g>')
    return "".join(out)

def word(x,y,size,anchor="start"):
    return (f'<text x="{x}" y="{y}" font-family="Ubuntu, DejaVu Sans, sans-serif" font-weight="700" font-size="{size}" fill="{CREAM}" text-anchor="{anchor}">Threat City</text>'
            f'<text x="{x}" y="{y+size*0.95}" font-family="Ubuntu, DejaVu Sans, sans-serif" font-weight="400" font-size="{size*0.62}" fill="{AMBER}" text-anchor="{anchor}" letter-spacing="2">Africa</text>')

def tile(inner, size):  # a tab icon tile
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="{BG}"/>{inner}</svg>'

concepts = {
  "1-shield": (shield_mark(115,110,135), tile(shield_mark(32,32,50,rays=False),64), "Nguni shield and crossed spears"),
  "2-za": (za_mark(30,35,170,150,4), tile(za_tab(6,8,52,48),64), "South Africa outline, Joburg pulse"),
  "3-city": (city_mark(110,110,170), tile(city_mark(32,32,54),64), "City skyline on a live signal"),
}
for k,(mark,tab,_) in concepts.items():
    open(f"{k}-full.svg","w").write(f'<svg xmlns="http://www.w3.org/2000/svg" width="620" height="220" viewBox="0 0 620 220"><rect width="620" height="220" fill="{BG}"/>{mark}{word(230,105,54)}</svg>')
    open(f"{k}-tab.svg","w").write(tab)
json.dump({k:v[2] for k,v in concepts.items()}, open("names.json","w"))
