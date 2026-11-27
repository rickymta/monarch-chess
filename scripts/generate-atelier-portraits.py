#!/usr/bin/env python3
"""Render the 10 Atelier sets: python3 scripts/generate-atelier-portraits.py.

Requires Python 3.10+ and Pillow with WebP support. Each token is enamelled
in three passes: the themed mount, its raised ornament, and the chess figure.
Drawing coordinates are in an 80 by 92 unit plane shared with Royal Collection.
"""
from pathlib import Path
import runpy
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
raster = runpy.run_path(str(HERE / 'generate-royal-portraits.py'))
contours = raster['contours']
expand_axes = raster['expand_axes']
draw_lines = raster['draw_lines']
pigment = raster['pigment']
SCALE = raster['SCALE']
SIZE = raster['SIZE']
EXPORT = raster['EXPORT']


# The silhouette and relief of each mount are different. The figure remains
# visible against both board colours via a light-on-dark or dark-on-light inset.
MOUNTS = {
    'lantern': {
        'palette': ('#fff6cf','#e9c481','#914b40','#583443','#705137','#f5ce91'),
        'outline': 'M37 10 Q33 4 39 3 Q45 1 45 7 L43 11 Q51 10 57 14 L58 18 Q65 21 66 31 L70 49 Q69 59 60 66 L56 71 L49 73 L49 77 L44 78 L46 84 L43 88 L39 82 L36 86 L34 83 L36 77 L31 76 L30 72 Q21 71 18 64 Q10 59 10 49 L14 31 Q14 23 22 18 L23 14 Q29 10 37 10 Z',
        'relief': 'M21 18 Q39 11 58 18 M15 31 Q17 22 27 20 M62 30 Q60 21 53 20 M14 50 Q16 61 25 66 M65 50 Q64 61 56 66 M23 68 Q39 74 56 67 M33 75 H47',
        'ornament': 'M33 12 Q39 7 46 12 L46 15 L33 15 Z',
        'figure': (.98,.92,0,0),
    },
    'shell': {
        'palette': ('#fff3e7','#efbcae','#76628c','#423654','#90594e','#eed2e9'),
        'outline': 'M33 74 Q28 67 19 60 Q12 54 11 49 Q4 45 9 38 Q4 30 13 26 Q12 17 21 18 Q24 10 31 14 Q38 5 44 13 Q52 7 57 15 Q66 13 66 22 Q75 24 71 31 Q78 37 72 43 Q76 51 67 55 Q60 62 51 67 L46 74 L50 79 Q45 84 40 79 Q33 83 29 78 Z',
        'relief': 'M14 29 Q12 39 20 48 M21 19 Q17 28 20 35 M31 15 Q26 18 25 24 M44 14 L43 19 M56 17 L54 23 M64 24 Q65 33 61 39 M70 33 Q71 42 65 49 M20 56 Q29 61 36 71 M59 58 Q48 65 43 73',
        'ornament': 'M32 75 L39 71 L48 74 L44 78 L38 77 L33 79 Z',
        'figure': (.92,.86,0,-1),
    },
    'circuit': {
        'palette': ('#e4faf9','#a5cccd','#22575c','#152e39','#285653','#aae2cf'),
        'outline': 'M18 14 H28 V10 H32 V14 H38 V9 H42 V14 H48 V10 H52 V14 H60 L66 20 V27 H70 V32 H66 V39 H72 V44 H66 V51 H70 V56 H66 V65 L60 71 H52 V77 H48 V71 H42 V79 H38 V71 H32 V77 H28 V71 H19 L14 66 V56 H10 V51 H14 V44 H8 V39 H14 V32 H10 V27 H14 V20 Z',
        'relief': 'M19 27 V21 H27 M52 20 H60 V27 M19 53 V59 L23 63 H28 M61 53 V58 L55 64 H51 M22 31 V35 M57 31 V35 M22 47 V50 M57 47 V50',
        'ornament': 'M29 65 H51 L48 68 H32 Z',
        'figure': (.96,.87,0,0),
    },
    'thistle': {
        'palette': ('#fff2f8','#d5b1d4','#654475','#30293f','#745477','#e4c6e9'),
        'outline': 'M40 6 L44 14 L49 8 L50 16 L57 12 L56 20 L63 17 L60 25 Q67 35 64 47 L70 43 L68 55 L62 58 L64 62 L56 65 L60 70 L48 71 L43 77 L44 81 L51 83 L44 86 L37 83 L29 85 L31 80 L38 77 L32 70 L20 72 L23 66 L15 63 L19 58 L12 56 L10 45 L17 48 Q14 34 21 25 L17 19 L24 21 L23 13 L30 18 L32 9 L36 14 Z',
        'relief': 'M24 25 L21 31 M31 19 L29 25 M39 15 V21 M47 19 L49 25 M55 25 L58 31 M14 51 L25 60 M66 50 L56 60 M25 65 L35 68 M55 65 L46 68',
        'ornament': 'M31 72 Q38 72 40 68 Q46 73 50 71 L43 77 L38 77 Z',
        'figure': (.87,.84,0,1),
    },
    'kite': {
        'palette': ('#fff3ca','#e6c17f','#814557','#523142','#86613f','#ead094'),
        'outline': 'M40 3 L71 31 L55 62 L43 72 L45 76 L52 74 L51 80 L46 79 L47 83 L54 82 L51 88 L45 85 L41 80 L38 73 L25 61 L9 31 Z',
        'relief': 'M40 9 L18 31 L22 40 M40 9 L62 30 L58 39 M14 32 L22 33 M65 32 L58 33 M29 58 L39 67 L51 55 M40 65 V70',
        'ornament': 'M10 31 L14 29 L19 34 L16 36 Z M64 32 L70 30 L66 37 L62 36 Z',
        'figure': (.82,.78,0,-5),
    },
    'acorn': {
        'palette': ('#faf1cc','#cebf8a','#555f3e','#303c2d','#735b3c','#e2d8a1'),
        'outline': 'M35 15 Q31 10 28 10 Q27 3 33 4 Q39 7 42 14 Q49 9 54 9 Q53 13 49 16 Q61 20 64 28 Q68 32 65 37 Q67 46 61 58 Q54 69 44 74 L40 80 L36 74 Q21 68 17 55 Q13 47 15 38 Q11 33 16 28 Q20 18 35 15 Z',
        'relief': 'M16 32 Q23 22 35 19 M47 20 Q59 22 64 32 M19 42 Q17 55 28 64 M60 43 Q60 53 53 61 M31 69 Q40 75 49 68',
        'ornament': 'M34 16 Q39 14 45 12 Q45 17 40 19 L33 20 Z',
        'figure': (.87,.84,0,2),
    },
    'ribbon': {
        'palette': ('#fcefe7','#e7bfb7','#8b435f','#48253f','#8d5868','#f1c5d7'),
        'outline': 'M18 19 Q28 9 43 13 Q55 16 65 10 L60 23 L68 34 L61 42 L67 52 L57 60 L63 74 L51 71 L45 82 L39 74 L30 83 L26 73 L14 76 L20 62 L12 53 L19 43 L12 32 Z',
        'relief': 'M19 22 Q32 14 44 17 Q55 19 60 16 M15 34 L23 26 M65 34 L58 40 M17 52 L24 58 M62 52 L55 58 M20 71 L28 65 M53 65 L59 71 M31 75 L36 69',
        'ornament': 'M21 61 Q30 65 40 61 Q48 66 56 61 L52 68 Q43 73 38 67 Q31 71 25 67 Z',
        'figure': (.90,.84,0,-1),
    },
    'porcelain': {
        'palette': ('#faf8e8','#bed6e1','#425782','#223755','#3c5882','#d3e5ec'),
        'outline': 'M29 10 Q40 7 51 10 L51 15 L47 18 L48 24 Q57 30 62 36 Q68 44 65 55 Q62 67 49 72 L50 77 L54 79 L51 83 Q41 86 28 82 L28 78 L32 76 L31 72 Q18 67 15 57 Q10 45 16 36 Q21 29 32 24 L33 19 L29 15 Z',
        'relief': 'M31 13 Q40 16 49 13 M32 20 Q40 22 48 19 M17 46 Q18 36 26 34 M62 48 Q63 41 57 36 M20 60 Q22 65 29 67 M59 60 Q56 65 50 67 M31 79 Q40 82 50 79',
        'ornament': 'M16 50 Q18 47 21 50 Q20 53 17 55 Z M59 51 Q61 47 64 50 Q63 54 60 55 Z',
        'figure': (.88,.79,0,7),
    },
    'antler': {
        'palette': ('#fff3db','#d1b795','#60534a','#332f32','#7e5e47','#e9cfaa'),
        'outline': 'M34 23 L29 20 L24 13 L23 6 L19 7 L20 16 L16 14 L13 8 L10 10 L13 18 L19 22 L15 23 L10 20 L8 22 L14 27 L22 27 L24 32 L19 36 L15 47 L17 60 L30 70 L39 79 L49 71 L62 61 L65 48 L61 36 L55 32 L58 27 L65 27 L72 22 L69 20 L64 23 L61 22 L67 18 L70 11 L67 9 L64 14 L60 16 L61 7 L57 6 L56 13 L51 20 L46 23 L40 20 Z',
        'relief': 'M17 24 L24 23 L29 28 M61 24 L56 23 L51 28 M20 43 L21 56 L29 64 M60 43 L59 56 L51 64 M34 70 L39 74 L46 69',
        'ornament': 'M36 24 L40 21 L44 24 L40 28 Z',
        'figure': (.85,.76,0,6),
    },
    'mosaic': {
        'palette': ('#fff2da','#cfc7a6','#4c6571','#2e404d','#766646','#e3cf94'),
        'outline': 'M25 10 H54 L68 25 V61 L54 77 H26 L12 62 V26 Z',
        'relief': 'M25 14 H53 L64 27 V60 L52 73 H28 L16 60 V28 Z M26 11 V17 M40 11 V16 M54 11 L51 18 M65 25 L59 29 M67 43 H61 M65 61 L59 56 M53 75 L50 69 M39 76 V69 M25 74 L29 68 M14 60 L20 56 M12 43 H18 M15 25 L21 29',
        'ornament': 'M19 26 L24 19 L28 22 L22 29 Z M54 21 L59 26 L55 30 L50 24 Z M21 59 L26 66 L30 63 L25 57 Z M54 58 L59 61 L52 67 L49 63 Z',
        'figure': (.94,.92,0,0),
    },
}


# The six heraldic charges occupy the centre of each mount. Documented once
# so a rank can be identified by its intrinsic outline throughout the set.
CHARGES = {
    'p': (
        'M26 64 Q26 61 31 58 L35 51 L35 46 Q27 42 28 35 Q29 28 36 26 Q38 22 40 21 Q44 23 45 26 Q53 29 53 36 Q53 43 46 46 L46 51 L51 58 Q55 61 55 64 Z',
        'M30 36 Q36 33 40 28 M33 43 Q40 47 48 42 M33 58 Q40 55 47 58',
    ),
    'r': (
        'M22 64 L24 59 L29 56 L30 40 L24 36 L23 20 L30 20 L30 26 L36 26 L36 19 L44 19 L44 26 L50 26 L50 20 L57 20 L57 36 L51 40 L52 56 L56 59 L59 64 Z',
        'M26 34 H55 M30 40 H51 M36 55 V49 Q40 43 45 49 V55 M26 59 H54',
    ),
    'n': (
        'M22 64 L25 59 Q30 55 29 51 Q22 46 23 38 Q23 31 29 25 L35 23 L40 14 L43 23 L49 18 L49 25 Q56 29 56 36 L62 43 L60 49 L52 49 L46 42 Q40 42 38 47 Q36 52 44 57 L53 61 L55 64 Z',
        'M27 43 Q25 34 36 28 M31 48 Q29 40 35 34 M45 30 Q48 28 51 31 M51 40 L57 44 M28 60 Q37 57 44 60',
    ),
    'b': (
        'M22 64 Q24 60 30 57 L35 49 Q23 45 25 36 Q26 30 33 24 Q39 18 40 11 Q46 16 49 22 L39 32 L43 35 L52 25 Q61 36 55 43 Q51 48 46 49 L49 56 Q56 60 58 64 Z',
        'M29 41 Q40 47 52 40 M34 53 L46 53 M27 60 Q40 57 52 60',
    ),
    'q': (
        'M21 64 Q24 60 31 56 L34 47 L28 40 L20 24 L31 30 L31 18 L39 26 L43 13 L47 26 L55 18 L53 31 L61 24 L55 40 L47 47 L50 56 Q58 61 60 64 Z',
        'M26 36 Q40 43 55 35 M31 42 Q41 48 51 41 M38 50 L41 47 L44 50 L41 55 Z M29 59 Q40 56 52 59',
    ),
    'k': (
        'M21 64 Q24 60 30 56 L34 47 L26 39 Q16 28 25 21 Q30 17 37 21 L38 17 L38 13 L33 13 L33 9 L38 9 L38 5 L43 5 L43 9 L48 9 L48 13 L43 13 L43 17 L44 21 Q52 17 57 22 Q64 30 55 40 L47 47 L50 56 Q57 59 60 64 Z',
        'M24 33 Q40 39 57 32 M40 22 Q35 28 40 35 Q45 28 40 22 M31 42 Q41 46 50 41 M35 53 H47 M29 59 Q41 56 52 59',
    ),
}


def transformed(path, placement=(1.,1.,0.,0.)):
    sx,sy,dx,dy=placement
    origin_x, origin_y = 40*SCALE,42*SCALE
    return [[(round(origin_x+(x-origin_x)*sx+dx*SCALE),
              round(origin_y+(y-origin_y)*sy+dy*SCALE)) for x,y in loop]
            for loop in contours(expand_axes(path))]


def render(art,role,white,paint):
    image=Image.new('RGBA',SIZE)
    draw=ImageDraw.Draw(image)
    palette=art['palette']
    outer='#41353c' if white else '#f2dfbd'
    accent=palette[4] if white else palette[5]
    figure_fill=palette[2] if white else palette[0]
    figure_edge=palette[3] if white else palette[1]
    engraving=palette[0] if white else palette[3]

    def fill(path,color):
        for loop in path:
            draw.polygon(loop,fill=color)

    mount=transformed(art['outline'])
    mask=Image.new('L',SIZE)
    mask_draw=ImageDraw.Draw(mask)
    for loop in mount:
        mask_draw.polygon(loop,fill=255)
    image.paste(paint,mask=mask)
    draw_lines(draw,mount,outer,1.8)
    draw_lines(draw,transformed(art['relief']),accent,1.1)
    fill(transformed(art['ornament']),accent)
    shape,detail=CHARGES[role]
    face=transformed(shape,art['figure'])
    fill(face,figure_fill)
    draw_lines(draw,face,figure_edge,1.55)
    draw_lines(draw,transformed(detail,art['figure']),engraving,1.15)
    return image.resize(EXPORT,Image.Resampling.LANCZOS)


def main():
    for name,art in MOUNTS.items():
        dest=ROOT/'assets'/'pieces2d'/('ink-'+name)/'v1'
        dest.mkdir(parents=True,exist_ok=True)
        for side in ('w','b'):
            white=side=='w'
            paint=pigment(art['palette'],white)
            for role in ('p','n','b','r','q','k'):
                piece=render(art,role,white,paint)
                piece.save(dest/(side+role+'.webp'),'WEBP',lossless=True,quality=95,method=4,exact=True)


if __name__=='__main__':
    main()
