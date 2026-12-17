"""모세 이야기 스토리보드 6장 (1920x1080 SVG -> PNG)."""
import math, random, subprocess, pathlib

OUT = pathlib.Path(__file__).parent / "boards"
OUT.mkdir(exist_ok=True)
W, H = 1920, 1080


def svg(body, defs=""):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}"><defs>{defs}</defs>{body}</svg>'


def grad(id_, stops, x2=0, y2=1):
    s = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{id_}" x1="0" y1="0" x2="{x2}" y2="{y2}">{s}</linearGradient>'


def rgrad(id_, stops):
    s = "".join(f'<stop offset="{o}" stop-color="{c}" stop-opacity="{a}"/>' for o, c, a in stops)
    return f'<radialGradient id="{id_}">{s}</radialGradient>'


def figure(x, y, s=1.0, color="#2b1d14", staff=True, arm_up=False, robe="#2b1d14"):
    """서 있는 인물 실루엣 (발 위치 x,y)."""
    k = s
    p = []
    # 몸(로브)
    p.append(f'<path d="M{x-38*k},{y} L{x-22*k},{y-150*k} Q{x},{y-175*k} {x+22*k},{y-150*k} L{x+38*k},{y} Z" fill="{robe}"/>')
    # 머리·두건
    p.append(f'<circle cx="{x}" cy="{y-190*k}" r="{22*k}" fill="{color}"/>')
    p.append(f'<path d="M{x-26*k},{y-185*k} Q{x},{y-232*k} {x+26*k},{y-185*k} L{x+30*k},{y-150*k} L{x-30*k},{y-150*k} Z" fill="{color}"/>')
    if staff:
        if arm_up:
            p.append(f'<line x1="{x+20*k}" y1="{y-150*k}" x2="{x+60*k}" y2="{y-215*k}" stroke="{color}" stroke-width="{14*k}" stroke-linecap="round"/>')
            p.append(f'<line x1="{x+40*k}" y1="{y-110*k}" x2="{x+85*k}" y2="{y-330*k}" stroke="#5a3b22" stroke-width="{9*k}" stroke-linecap="round"/>')
        else:
            p.append(f'<line x1="{x+18*k}" y1="{y-140*k}" x2="{x+48*k}" y2="{y-100*k}" stroke="{color}" stroke-width="{13*k}" stroke-linecap="round"/>')
            p.append(f'<line x1="{x+52*k}" y1="{y}" x2="{x+52*k}" y2="{y-235*k}" stroke="#5a3b22" stroke-width="{9*k}" stroke-linecap="round"/>')
    return "".join(p)


def board1():
    defs = grad("sky", [(0, "#f6c68a"), (0.55, "#f9e1b5"), (1, "#f9e1b5")]) + grad("river", [(0, "#5f9fb3"), (1, "#2f6a80")]) + rgrad("sun", [(0, "#fff6d8", 1), (1, "#fff6d8", 0)])
    b = [f'<rect width="{W}" height="{H}" fill="url(#sky)"/>',
         '<circle cx="1400" cy="330" r="260" fill="url(#sun)"/><circle cx="1400" cy="330" r="80" fill="#fff3cf"/>',
         '<path d="M0,520 Q300,470 620,505 T1300,490 T1920,505 L1920,560 L0,560 Z" fill="#d7a86e"/>',
         '<path d="M150,520 l40,-90 l40,90 Z M260,520 l60,-130 l60,130 Z" fill="#c4935c"/>',
         f'<rect y="545" width="{W}" height="{H-545}" fill="url(#river)"/>']
    rnd = random.Random(1)
    for i in range(14):
        y = 600 + i * 34
        b.append(f'<path d="M{rnd.randint(0,1700)},{y} q60,-10 120,0 t120,0" stroke="#bfe0ea" stroke-width="4" fill="none" opacity="0.5"/>')
    # 바구니
    b.append('<ellipse cx="960" cy="745" rx="170" ry="22" fill="#1f4f60" opacity="0.5"/>')
    b.append('<path d="M800,700 Q960,790 1120,700 L1100,660 Q960,700 820,660 Z" fill="#a8763e"/>')
    for i in range(9):
        x = 830 + i * 33
        b.append(f'<line x1="{x}" y1="668" x2="{x+8}" y2="735" stroke="#7d5428" stroke-width="5"/>')
    b.append('<path d="M820,660 Q960,610 1100,660 Q960,690 820,660 Z" fill="#efe3c8"/>')
    # 갈대 (앞)
    for i in range(70):
        x = rnd.choice([rnd.randint(0, 560), rnd.randint(1380, 1920)])
        h = rnd.randint(260, 520)
        lean = rnd.randint(-40, 40)
        b.append(f'<path d="M{x},{H} Q{x+lean/2},{H-h/2} {x+lean},{H-h}" stroke="#3f6b2e" stroke-width="{rnd.randint(6,11)}" fill="none"/>')
        if rnd.random() < 0.5:
            b.append(f'<ellipse cx="{x+lean}" cy="{H-h}" rx="9" ry="30" fill="#6b4a2a" transform="rotate({lean/3} {x+lean} {H-h})"/>')
    return svg("".join(b), defs)


def board2():
    defs = grad("sky", [(0, "#3a2a5a"), (0.6, "#c0624a"), (1, "#e8a05a")]) + rgrad("glow", [(0, "#ffdc7a", 0.9), (0.5, "#ff9a3a", 0.35), (1, "#ff7a2a", 0)])
    b = [f'<rect width="{W}" height="{H}" fill="url(#sky)"/>',
         '<path d="M0,640 L380,300 L620,520 L900,220 L1260,560 L1560,380 L1920,620 L1920,1080 L0,1080 Z" fill="#5b3a3a"/>',
         '<path d="M0,760 Q500,700 960,740 T1920,720 L1920,1080 L0,1080 Z" fill="#8a5a3c"/>',
         '<circle cx="1240" cy="640" r="330" fill="url(#glow)"/>']
    # 떨기나무
    rnd = random.Random(2)
    for i in range(22):
        a = -math.pi / 2 + rnd.uniform(-1.1, 1.1)
        L = rnd.randint(90, 170)
        b.append(f'<line x1="1240" y1="800" x2="{1240+L*math.cos(a):.0f}" y2="{800+L*math.sin(a):.0f}" stroke="#3a2416" stroke-width="9" stroke-linecap="round"/>')
    for i in range(16):
        cx = 1240 + rnd.randint(-160, 160)
        cy = 680 + rnd.randint(-110, 60)
        h = rnd.randint(110, 200)
        b.append(f'<path d="M{cx-35},{cy+40} Q{cx-40},{cy-h/2} {cx},{cy-h} Q{cx+40},{cy-h/2} {cx+35},{cy+40} Z" fill="{rnd.choice(["#ff8a2a", "#ffb43a", "#ffd25a"])}" opacity="0.85"/>')
    b.append('<path d="M1200,820 Q1240,780 1280,820 Z" fill="#3a2416"/>')
    b.append(figure(620, 860, 1.35, color="#2a1a12", robe="#3a2418"))
    return svg("".join(b), defs)


def board3():
    defs = grad("wall", [(0, "#c9a86a"), (1, "#8a6a3a")]) + grad("floor", [(0, "#6a4a2a"), (1, "#3a2814")])
    b = [f'<rect width="{W}" height="{H}" fill="url(#wall)"/>',
         f'<rect y="760" width="{W}" height="320" fill="url(#floor)"/>']
    for x in (150, 470, 1450, 1770):
        b.append(f'<rect x="{x-55}" y="80" width="110" height="690" fill="#a8844a"/><rect x="{x-75}" y="60" width="150" height="40" fill="#7a5a2a"/><path d="M{x-75},100 Q{x},170 {x+75},100" fill="#2f6a6a"/>')
        for k in range(6):
            b.append(f'<rect x="{x-55}" y="{180+k*95}" width="110" height="10" fill="#7a5a2a"/>')
    # 왕좌·왕
    b.append('<rect x="1060" y="420" width="300" height="360" rx="20" fill="#d8b44a"/><rect x="1090" y="380" width="240" height="70" rx="10" fill="#2f6a6a"/>')
    b.append('<path d="M1130,780 L1150,560 Q1210,520 1270,560 L1290,780 Z" fill="#f2ead2"/>')
    b.append('<circle cx="1210" cy="500" r="34" fill="#8a5a34"/>')
    b.append('<path d="M1165,500 L1175,430 L1210,410 L1245,430 L1255,500 L1235,480 L1185,480 Z" fill="#2f5a8a"/><path d="M1190,470 L1230,470 L1225,430 L1195,430 Z" fill="#e8c24a"/>')
    b.append('<path d="M1170,500 L1150,580 L1270,580 L1250,500 Z" fill="#2f5a8a" opacity="0.9"/>')
    # 계단
    for k in range(3):
        b.append(f'<rect x="{1000-k*40}" y="{780+k*30}" width="{420+k*80}" height="30" fill="#5a3e20"/>')
    b.append(figure(640, 900, 1.5, color="#2a1a12", robe="#4a3020", arm_up=True))
    return svg("".join(b), defs)


def board4():
    defs = grad("sky", [(0, "#140a12"), (0.6, "#4a1a18"), (1, "#b8442a")])
    b = [f'<rect width="{W}" height="{H}" fill="url(#sky)"/>']
    # 도시 실루엣
    b.append('<path d="M0,820 L0,700 L120,700 L120,640 L260,640 L260,720 L420,720 L420,600 L520,520 L620,600 L620,700 L800,700 L800,660 L980,660 L980,740 L1180,740 L1180,560 L1260,560 L1260,690 L1440,690 L1440,620 L1600,620 L1600,710 L1760,710 L1760,650 L1920,650 L1920,1080 L0,1080 Z" fill="#0c0608"/>')
    b.append('<path d="M1380,820 L1520,420 L1660,820 Z" fill="#1a0c0c"/>')
    rnd = random.Random(4)
    for i in range(900):
        x = rnd.gauss(900, 520)
        y = rnd.gauss(380, 170)
        a = rnd.uniform(-0.4, 0.4)
        b.append(f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="{rnd.uniform(5,11):.1f}" ry="3" fill="#9a8040" opacity="{rnd.uniform(0.5,1):.2f}" transform="rotate({a*57:.0f} {x:.0f} {y:.0f})"/>')
    b.append('<circle cx="300" cy="200" r="60" fill="#5a1a14" opacity="0.6"/>')
    return svg("".join(b), defs)


def board5():
    defs = grad("sky", [(0, "#7aa8c8"), (1, "#d8e8ee")]) + grad("wall", [(0, "#1f5a7a"), (1, "#3a8aa8")], x2=1, y2=0) + grad("wall2", [(0, "#3a8aa8"), (1, "#1f5a7a")], x2=1, y2=0)
    b = [f'<rect width="{W}" height="{H}" fill="url(#sky)"/>',
         '<path d="M0,1080 L0,120 Q240,60 520,140 Q640,160 760,1080 Z" fill="url(#wall)"/>',
         '<path d="M1920,1080 L1920,120 Q1680,60 1400,140 Q1280,160 1160,1080 Z" fill="url(#wall2)"/>',
         '<path d="M760,1080 L900,420 L1020,420 L1160,1080 Z" fill="#c8a870"/>']
    rnd = random.Random(5)
    for i in range(30):
        y = rnd.randint(150, 1050)
        b.append(f'<path d="M{rnd.randint(40,500)},{y} q40,-20 80,0" stroke="#bfe6f2" stroke-width="5" fill="none" opacity="0.6"/>')
        y = rnd.randint(150, 1050)
        b.append(f'<path d="M{rnd.randint(1420,1880)},{y} q-40,-20 -80,0" stroke="#bfe6f2" stroke-width="5" fill="none" opacity="0.6"/>')
    # 사람들 (작게, 멀어질수록 작게)
    for i in range(40):
        t = rnd.random()
        y = 440 + t * 560
        s = 0.12 + t * 0.32
        half = 60 + t * 140
        x = 960 + rnd.uniform(-half, half)
        b.append(figure(x, y, s, color="#3a2a1a", robe=rnd.choice(["#5a3a2a", "#7a5a3a", "#4a3a5a"]), staff=False))
    b.append(figure(960, 1040, 0.9, color="#2a1a12", robe="#4a3020", arm_up=True))
    return svg("".join(b), defs)


def board6():
    defs = grad("sky", [(0, "#1a1a2a"), (0.6, "#4a4a6a"), (1, "#8a7a6a")]) + rgrad("light", [(0, "#fff4d0", 0.95), (1, "#fff4d0", 0)])
    b = [f'<rect width="{W}" height="{H}" fill="url(#sky)"/>']
    rnd = random.Random(6)
    for i in range(10):
        cx, cy = rnd.randint(0, 1920), rnd.randint(60, 300)
        b.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{rnd.randint(200,380)}" ry="{rnd.randint(50,90)}" fill="#2a2a3a" opacity="0.8"/>')
    b.append('<circle cx="960" cy="230" r="360" fill="url(#light)"/>')
    for i in range(7):
        a = math.pi / 2 + (i - 3) * 0.16
        b.append(f'<path d="M960,230 L{960+1100*math.cos(a)-40:.0f},{230+1100*math.sin(a):.0f} L{960+1100*math.cos(a)+40:.0f},{230+1100*math.sin(a):.0f} Z" fill="#fff4d0" opacity="0.10"/>')
    b.append('<path d="M0,1080 L0,860 L520,700 L800,560 L960,520 L1120,560 L1420,700 L1920,860 L1920,1080 Z" fill="#3a2e28"/>')
    b.append('<path d="M700,620 L960,520 L1220,620 L1100,640 L960,600 L820,640 Z" fill="#5a4a3e"/>')
    # 돌판 두 개
    for x in (850, 980):
        b.append(f'<path d="M{x},560 L{x},400 Q{x+45},350 {x+90},400 L{x+90},560 Z" fill="#b8b0a0" stroke="#6a6258" stroke-width="5"/>')
        for k in range(5):
            b.append(f'<line x1="{x+18}" y1="{430+k*24}" x2="{x+72}" y2="{430+k*24}" stroke="#6a6258" stroke-width="5" stroke-linecap="round"/>')
    # 무릎 꿇은 인물
    b.append('<path d="M900,760 Q940,660 1000,690 L1050,760 Z" fill="#4a3020"/><circle cx="985" cy="655" r="26" fill="#2a1a12"/>')
    b.append('<line x1="1060" y1="770" x2="1110" y2="560" stroke="#5a3b22" stroke-width="9" stroke-linecap="round"/>')
    return svg("".join(b), defs)


NAMES = ["01-basket", "02-bush", "03-pharaoh", "04-plague", "05-sea", "06-tablets"]
for n, f in zip(NAMES, [board1, board2, board3, board4, board5, board6]):
    p = OUT / f"{n}.svg"
    p.write_text(f())
    subprocess.run(["rsvg-convert", "-w", str(W), "-h", str(H), "-o", str(OUT / f"{n}.png"), str(p)], check=True)
print("ok")
