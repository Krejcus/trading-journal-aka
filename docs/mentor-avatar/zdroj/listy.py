"""Snímky z film/ poskládá na listy pro appku (assets/mentor/*.webp) a zapíše clips.json. Spouštět z této složky."""
import json, math
from PIL import Image
import anim, memo

SIZE, ROW, OUT = 272, 8, '../../../assets/mentor/'
COUNT = json.load(open('count.json'))
# Nástup ruky, začátek smyčky a snímek pro omezený pohyb.
LEAD = dict(think=12, point=12, remind=12, warn=12, praise=12)
LOOP = dict(think=14, point=26, remind=12, warn=14, praise=27)
STILL = dict(calm=5, talk=0, think=20, point=32, remind=40, warn=30, doubt=10, praise=18, comfort=10)


def face(name, k):
    """Střed obličeje v bodech listu; záběr má šířku 2.45 a střed (.10, -.065), viz anim.py."""
    p = anim.pose(name, k, memo.Pose)
    x, y = p.dx + .55 * math.sin(p.yaw), p.dy - .55 * math.sin(p.pitch)
    return [round((x - .10) / 2.45 * SIZE, 1), round(-(y + .065) / 2.45 * SIZE, 1)]


clips = {}
for name, count in COUNT.items():
    sheet = Image.new('RGBA', (ROW * SIZE, -(-count // ROW) * SIZE))
    for k in range(count):
        frame = Image.open(f'film/{name}-{k:03d}.png').convert('RGBA').resize((SIZE, SIZE), Image.LANCZOS)
        sheet.paste(frame, (k % ROW * SIZE, k // ROW * SIZE))
    sheet.save(f'{OUT}{name}.webp', quality=80, method=4, alpha_quality=90)
    clips[name] = dict(n=count, lead=LEAD.get(name, 0), loop=LOOP.get(name, 0), still=STILL[name], at=[face(name, k) for k in range(count)])
with open(OUT + 'clips.json', 'w') as out:
    out.write(json.dumps(dict(size=SIZE, row=ROW, clips=clips), separators=(',', ':')) + '\n')
