"""Compose the Logan Quest LinkedIn launch video (1080x1350, 4:5) from simulator clips."""
import os, re, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

D = os.path.dirname(os.path.abspath(__file__))
CL = os.path.join(D, "clips")
OUT = os.path.join(D, "out"); os.makedirs(OUT, exist_ok=True)
REPO = sys.argv[1]
ICON = os.path.join(REPO, "LoganQuest/Assets.xcassets/AppIcon.appiconset/AppIcon.png")
W, H, FPS = 1080, 1350, 30

NAVY, NAVY_D = (22, 56, 88), (8, 26, 44)
GOLD, CREAM = (247, 189, 52), (251, 243, 226)
ORANGE, ORANGE_D = (240, 122, 70), (186, 62, 42)

def font(size, weight="Bold"):
    f = ImageFont.truetype("/System/Library/Fonts/SFNS.ttf", size)
    try: f.set_variation_by_name(weight)
    except Exception: pass
    return f

def gradient(top, bottom):
    im = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(im)
    for y in range(H):
        t = y / (H - 1)
        d.line([(0, y), (W, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return im

def centered(d, y, text, f, fill):
    w = d.textlength(text, font=f)
    d.text(((W - w) / 2, y), text, font=f, fill=fill)

def rounded_icon(size):
    ic = Image.open(ICON).convert("RGBA").resize((size, size), Image.LANCZOS)
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.225), fill=255)
    ic.putalpha(m)
    return ic

def paste_shadowed(bg, im, x, y, blur=30, alpha=110, dy=18):
    sh = Image.new("RGBA", bg.size, (0, 0, 0, 0))
    a = im.split()[-1].point(lambda v: v * alpha // 255)
    s = Image.new("RGBA", im.size, (0, 0, 0, 255)); s.putalpha(a)
    sh.paste(s, (x, y + dy), s)
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    bg.alpha_composite(sh); bg.alpha_composite(im, (x, y))

# Phone geometry
SW, SH = 470, 1022            # screen size (1206x2622 scaled)
BZ = 14                       # bezel
PX, PY = (W - SW) // 2, 292   # screen top-left
SR = 66                       # screen corner radius

def card(kind):
    if kind == "title":
        bg = gradient(ORANGE, ORANGE_D).convert("RGBA")
        paste_shadowed(bg, rounded_icon(340), (W - 340) // 2, 250)
        d = ImageDraw.Draw(bg)
        centered(d, 650, "Logan Quest", font(118), "white")
        centered(d, 800, "is live on the", font(64, "Semibold"), CREAM)
        centered(d, 880, "App Store.", font(64, "Semibold"), CREAM)
    else:
        bg = gradient(NAVY, NAVY_D).convert("RGBA")
        paste_shadowed(bg, rounded_icon(260), (W - 260) // 2, 230, alpha=160)
        d = ImageDraw.Draw(bg)
        centered(d, 545, "Logan Quest", font(104), "white")
        centered(d, 690, "Free on the App Store", font(56, "Semibold"), GOLD)
        centered(d, 790, "7 stops  ·  ~20 min walk  ·  1 prize box", font(38, "Medium"), CREAM)
        pill_text = "Search “Logan Quest”"
        f = font(44, "Semibold"); tw = d.textlength(pill_text, font=f)
        x0 = (W - tw) / 2 - 44
        d.rounded_rectangle([x0, 980, W - x0, 1080], radius=50, fill=GOLD)
        centered(d, 1004, pill_text, f, NAVY_D)
        centered(d, 1110, "No ads  ·  No tracking  ·  iPhone", font(30, "Medium"), (170, 190, 210))
    p = os.path.join(OUT, f"card_{kind}.png"); bg.convert("RGB").save(p); return p

def app_bg(step, caption):
    bg = gradient(NAVY, NAVY_D).convert("RGBA")
    d = ImageDraw.Draw(bg)
    f = font(30, "Heavy"); tw = d.textlength(step, font=f)
    x0 = (W - tw) / 2 - 22
    d.rounded_rectangle([x0, 70, W - x0, 120], radius=25, fill=GOLD)
    centered(d, 76, step, f, NAVY_D)
    centered(d, 150, caption, font(64), "white")
    # bezel with shadow
    bez = Image.new("RGBA", (SW + 2 * BZ, SH + 2 * BZ), (0, 0, 0, 0))
    ImageDraw.Draw(bez).rounded_rectangle([0, 0, bez.width - 1, bez.height - 1], radius=SR + BZ, fill=(12, 12, 14, 255))
    paste_shadowed(bg, bez, PX - BZ, PY - BZ, blur=40, alpha=170, dy=24)
    p = os.path.join(OUT, f"bg_{step}.png"); bg.convert("RGB").save(p); return p

def mask():
    m = Image.new("L", (SW, SH), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, SW - 1, SH - 1], radius=SR, fill=255)
    p = os.path.join(OUT, "mask.png"); m.save(p); return p

MASK = mask()

def run(args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)

VO = os.path.join(D, "vo")
LINES = [
    "Logan Quest is live on the App Store!",
    "It turns a walk around downtown Logan into a scavenger hunt.",
    "Every stop has a riddle. Stuck? Grab a hint.",
    "Get it right, and the stop unlocks.",
    "Check off all seven stops. It's about a twenty-minute walk.",
    "Find them all, and the prize box opens.",
    "Logan Quest. Free on the App Store. Go find it!",
]
LEAD, TAIL = 0.15, 0.45

def dur_of(path):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]))

def chunks(line, maxw=5):
    out = []
    for sent in re.split(r"(?<=[.!?,])\s+", line):
        words = sent.split()
        n = max(1, -(-len(words) // maxw))
        size = -(-len(words) // n)
        out += [" ".join(words[i:i + size]) for i in range(0, len(words), size)]
    return out

def caption_png(text, name):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    f = font(50, "Bold")
    tw = d.textlength(text, font=f)
    x0, y0 = (W - tw) / 2 - 30, 1168
    d.rounded_rectangle([x0, y0, W - x0, y0 + 82], radius=22, fill=(0, 0, 0, 185))
    d.text(((W - tw) / 2, y0 + 12), text, font=f, fill="white")
    p = os.path.join(OUT, name); im.save(p); return p

CHUNKS = [
    ["Logan Quest is live", "on the App Store!"],
    ["It turns a walk around", "downtown Logan", "into a scavenger hunt."],
    ["Every stop has a riddle.", "Stuck?", "Grab a hint."],
    ["Get it right,", "and the stop unlocks."],
    ["Check off all seven stops.", "It's about a", "twenty-minute walk."],
    ["Find them all,", "and the prize box opens."],
    ["Logan Quest.", "Free on the App Store.", "Go find it!"],
]

def captions_for(i, vo_dur):
    """[(png, t0, t1)] for line i, timed by character share across the spoken line."""
    cs = CHUNKS[i]; total = sum(len(c) for c in cs); t = LEAD; res = []
    for k, c in enumerate(cs):
        dt = vo_dur * len(c) / total
        end = t + dt if k < len(cs) - 1 else t + dt + TAIL - 0.05
        res.append((caption_png(c, f"cap{i}_{k}.png"), t, end)); t += dt
    return res

def run(args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)

def segment(i, dur, base_inputs, base_filter):
    """base_filter must produce [base]; captions and voice are layered on top."""
    vo = os.path.join(VO, f"vo{i}.wav")
    caps = captions_for(i, dur_of(vo))
    inputs = list(base_inputs)
    n = len(inputs) // 2 if False else None
    idx = sum(1 for a in inputs if a == "-i")
    f = base_filter; last = "base"
    for k, (png, t0, t1) in enumerate(caps):
        inputs += ["-loop", "1", "-t", f"{dur}", "-i", png]
        f += f";[{last}][{idx}:v]overlay=0:0:enable='between(t,{t0:.3f},{t1:.3f})'[c{k}]"
        last = f"c{k}"; idx += 1
    inputs += ["-i", vo]
    f += f";[{last}]format=yuv420p[o];[{idx}:a]adelay={int(LEAD*1000)}:all=1,apad,atrim=0:{dur},aresample=48000[a]"
    out = os.path.join(OUT, f"p{i}.mp4")
    run([*inputs, "-filter_complex", f, "-map", "[o]", "-map", "[a]", "-t", f"{dur}",
         "-c:v", "libx264", "-crf", "17", "-r", str(FPS), "-c:a", "aac", "-b:a", "160k", "-ac", "2", out])
    return out

def seg_dur(i, extra=0.0):
    return round(LEAD + dur_of(os.path.join(VO, f"vo{i}.wav")) + TAIL + extra, 3)

def still(i, png, extra=0.0):
    dur = seg_dur(i, extra)
    return segment(i, dur, ["-loop", "1", "-t", f"{dur}", "-i", png], f"[0:v]fps={FPS},format=rgba[base]")

# Answer field on the riddle screen, in 1206x2622 source pixels: blurred so the video doesn't spoil it.
def clip(i, src, start, end, bg, blur_from=None, max_speed=1.6, extra=0.0):
    dur = seg_dur(i, extra)
    speed = min(max_speed, max(1.0, (end - start) / dur))
    v = f"[0:v]trim={start}:{end},setpts=PTS-STARTPTS,fps=60"
    if blur_from is not None:
        v += (f",split[a][b];[b]crop=480:96:122:1328,boxblur=14:2[bl];"
              f"[a][bl]overlay=122:1328:enable='gte(t,{blur_from})'")
    v += (f",setpts=PTS/{speed},fps={FPS},tpad=stop_mode=clone:stop_duration={dur},trim=0:{dur},"
          f"scale={SW}:{SH}:flags=lanczos,format=rgba[s];[2:v]format=gray[m];[s][m]alphamerge[sm];"
          f"[1:v][sm]overlay={PX}:{PY},format=rgba[base]")
    return segment(i, dur, ["-i", os.path.join(CL, src), "-loop", "1", "-t", f"{dur}", "-i", bg,
                            "-loop", "1", "-t", f"{dur}", "-i", MASK], v)

parts = [
    still(0, card("title"), extra=0.3),
    clip(1, "a_cfr.mp4", 2.3, 6.5, app_bg("WALK", "Explore downtown Logan")),
    clip(2, "a_cfr.mp4", 14.5, 19.5, app_bg("SOLVE", "A riddle at every stop"), blur_from=3.8),
    clip(3, "a_cfr.mp4", 25.45, 25.95, app_bg("UNLOCK", "Get it right. Unlocked!"), blur_from=0),
    clip(4, "a_cfr.mp4", 32.0, 35.6, app_bg("TRACK", "Check off all 7 stops")),
    clip(5, "b_cfr.mp4", 1.9, 5.6, app_bg("WIN", "Then open the prize box"), extra=0.6),
    still(6, card("end"), extra=0.8),
]
lst = os.path.join(OUT, "list.txt")
with open(lst, "w") as f:
    f.writelines(f"file '{p}'\n" for p in parts)
final = os.path.join(OUT, "logan-quest-linkedin.mp4")
run(["-f", "concat", "-safe", "0", "-i", lst, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
     "-c:a", "aac", "-b:a", "160k", "-af", "loudnorm=I=-14:TP=-1.5", "-movflags", "+faststart", final])
print(final)
