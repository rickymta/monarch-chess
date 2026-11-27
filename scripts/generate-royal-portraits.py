#!/usr/bin/env python3
"""Render the ten Royal Collection 2D designs to assets/pieces2d.

Run from any directory with Python 3.10+ and Pillow with WebP support:
    python3 scripts/generate-royal-portraits.py

All silhouettes and engraving strokes are original drawing paths in this file.
The drawing plane is 80 x 92 units. The renderer supersamples at 5x before
exporting lossless 240 x 276 WebP portraits with a transparent background.
"""
from math import ceil, sin, pi
from pathlib import Path
import re

from PIL import Image, ImageColor, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
ART_WIDTH, ART_HEIGHT, SCALE = 80, 92, 5
SIZE = (ART_WIDTH * SCALE, ART_HEIGHT * SCALE)
EXPORT = (240, 276)

# Each theme has its own foot, stem, engraving, and six hand-drawn crowns.
# For each head, the second path is the engraving visible on the front face.
THEMES = {
    "arabesque": {
        "palette": ("#fff0c4", "#cba673", "#54405e", "#302637", "#976248", "#edc48a"),
        "base": "M16 79 Q19 73 29 74 Q40 70 51 74 Q61 73 64 79 L61 83 Q40 87 19 83 Z",
        "stem": "M23 75 Q37 65 33 56 Q28 53 30 48 Q32 42 40 42 Q48 42 50 48 Q52 54 47 57 Q44 65 57 75 Z",
        "trim": "M27 73 Q38 70 36 62 Q41 57 44 62 Q43 68 51 73 M32 51 Q40 56 48 51",
        "heads": {
            "p": ("M32 49 Q21 40 30 32 Q38 28 40 19 Q44 29 50 32 Q60 40 48 49 L43 53 L37 53 Z","M32 42 Q40 40 40 30 Q47 40 42 46"),
            "r": ("M25 52 L25 36 Q18 32 20 23 L21 15 L27 16 L28 23 L34 23 L36 14 L43 14 L46 23 L52 23 L53 16 L59 15 L60 24 Q62 32 54 36 L54 52 Z","M23 30 Q40 36 57 30 M33 49 L33 43 Q33 38 40 35 Q47 38 47 43 L47 49"),
            "n": ("M24 57 Q20 47 24 34 Q28 24 38 20 L43 9 L47 18 L53 16 L51 25 Q58 29 60 38 L66 44 Q66 51 58 52 L49 46 L45 40 Q34 43 40 54 L44 59 Z","M28 48 Q29 32 40 27 Q38 34 35 39 M48 30 Q51 28 54 32 M55 43 L61 45"),
            "b": ("M30 49 Q16 38 29 25 Q38 17 40 7 Q47 16 50 22 L39 33 L44 36 L54 26 Q65 39 50 49 Q40 55 30 49 Z","M28 42 Q39 45 48 41 M32 35 Q36 29 39 25"),
            "q": ("M28 48 Q20 43 19 34 Q16 27 14 21 Q23 24 28 30 L30 14 Q37 19 40 26 Q44 16 51 11 L52 28 Q59 21 66 18 Q63 30 60 35 Q59 44 52 48 L47 52 L33 52 Z","M23 36 Q30 34 33 42 Q40 32 46 41 Q51 33 58 34 M40 29 L43 32 L40 35 L37 32 Z"),
            "k": ("M28 49 Q19 43 21 35 Q12 24 22 17 Q29 11 36 18 L38 15 L38 11 L33 11 L33 7 L38 7 L38 3 L42 3 L42 7 L47 7 L47 11 L42 11 L42 15 L44 18 Q52 11 58 17 Q67 24 59 35 Q61 43 52 49 L46 52 L34 52 Z","M24 24 Q31 16 36 29 M56 24 Q50 16 44 29 M23 38 Q40 46 57 38 M40 22 L44 30 L40 35 L36 30 Z"),
        },
    },
    "glacier": {
        "palette": ("#effffe", "#b0d3e0", "#32596d", "#172c48", "#48718e", "#c1eff1"),
        "base": "M12 80 L24 72 L53 71 L67 78 L62 84 L19 85 Z",
        "stem": "M24 74 L30 62 L27 57 L31 46 L39 41 L49 46 L53 54 L47 63 L56 73 L43 80 Z",
        "trim": "M30 57 L40 52 L49 47 M40 52 L35 65 L44 75 L47 63 M20 79 L39 81 L59 78",
        "heads": {
            "p": ("M32 52 L24 40 L28 29 L41 21 L53 31 L55 41 L47 51 L40 54 Z","M28 29 L38 40 L41 21 M38 40 L53 31 M38 40 L40 51"),
            "r": ("M26 52 L25 39 L20 34 L18 18 L27 20 L29 28 L34 26 L35 16 L45 16 L46 26 L52 27 L53 18 L62 17 L60 33 L55 39 L53 52 Z","M21 33 L39 36 L59 32 M26 40 L39 36 L34 50 M39 36 L52 49"),
            "n": ("M25 60 L21 47 L25 30 L38 23 L43 10 L46 22 L52 17 L53 27 L59 33 L60 42 L66 46 L62 54 L52 51 L45 43 L39 48 L42 57 L47 60 Z","M25 30 L36 34 L38 23 M21 47 L36 34 L26 55 M46 22 L54 32 L47 34 L36 34 M54 40 L62 48"),
            "b": ("M29 51 L22 42 L26 27 L37 17 L42 6 L51 20 L41 32 L45 35 L54 25 L60 39 L52 49 L41 55 Z","M25 39 L36 42 L41 49 L53 44 M36 42 L41 32 M29 28 L36 33"),
            "q": ("M27 51 L22 40 L15 22 L27 29 L29 14 L38 25 L43 8 L48 25 L57 13 L55 28 L67 19 L58 39 L53 50 L41 54 Z","M16 23 L32 38 L29 17 M32 38 L42 28 L50 38 L56 16 M66 21 L50 38 L41 50 Z"),
            "k": ("M26 51 L19 36 L22 23 L29 16 L36 18 L38 14 L32 13 L33 8 L37 8 L38 3 L43 4 L43 8 L48 9 L48 13 L43 14 L45 18 L52 16 L61 24 L60 39 L53 50 L41 54 Z","M21 27 L37 32 L30 18 M52 18 L44 32 L60 26 M26 43 L40 34 L54 44 L40 51 Z"),
        },
    },
    "bamboo": {
        "palette": ("#fff5ce", "#d3ce9c", "#456752", "#263f37", "#697746", "#d6e6ac"),
        "base": "M15 78 Q26 74 40 76 Q54 73 65 77 L62 83 Q39 86 18 83 Z",
        "stem": "M25 77 Q34 72 34 64 L33 60 L35 57 L34 48 L38 42 L47 45 L47 57 L50 60 L47 65 Q47 72 56 76 Z",
        "trim": "M33 59 Q40 61 48 58 M34 64 Q40 66 47 63 M36 73 Q36 67 42 66 M43 69 Q50 67 53 72",
        "heads": {
            "p": ("M35 51 Q26 46 25 36 Q30 36 34 40 Q34 28 42 19 Q44 30 42 35 Q49 27 56 27 Q55 40 45 51 Z","M39 48 Q42 39 52 30 M37 44 L39 32 M28 39 L35 46"),
            "r": ("M25 52 L27 39 L22 36 L20 19 L27 18 L29 25 L34 25 L34 15 L43 15 L45 25 L50 24 L51 17 L58 17 L60 35 L55 39 L53 51 Z","M24 32 Q39 35 58 31 M27 39 Q41 42 54 38 M33 49 L34 43 M46 49 L47 43"),
            "n": ("M22 59 Q22 47 28 38 Q18 35 18 28 Q25 28 30 31 Q26 25 30 17 Q36 20 39 25 L46 12 L49 23 L54 21 L53 29 Q58 33 59 40 L65 46 L62 52 L52 50 L45 43 Q37 44 40 52 L47 58 Z","M27 49 Q31 40 38 34 Q36 28 32 23 M46 32 L52 34 M53 43 L59 46"),
            "b": ("M29 50 Q24 47 24 40 Q18 37 19 32 Q24 34 27 36 Q26 24 39 10 Q44 15 49 22 L40 34 L44 36 L52 27 Q62 40 52 47 Q43 54 29 50 Z","M28 41 Q32 30 37 25 M28 47 Q43 49 53 43"),
            "q": ("M28 50 Q20 40 18 30 L16 21 Q24 23 31 34 Q26 22 31 14 Q37 18 39 30 Q42 17 49 11 Q53 19 48 32 Q55 23 65 19 Q64 30 56 41 L51 50 Z","M21 29 L30 40 M33 22 L37 39 M47 20 L43 40 M58 28 L51 40 M29 44 Q41 48 53 43"),
            "k": ("M28 50 Q22 44 22 37 Q17 32 17 23 Q27 23 31 30 Q27 20 31 17 L36 20 L37 14 L33 13 L33 9 L37 9 L38 3 L43 3 L43 9 L49 9 L48 13 L43 14 L43 22 Q48 17 53 17 Q54 24 49 30 Q58 22 63 23 Q65 32 57 38 Q57 47 51 50 Z","M21 27 L31 38 M58 28 L50 38 M40 22 L40 38 M27 43 Q40 48 54 42"),
        },
    },
    "raven": {
        "palette": ("#f1edf6", "#bbb8d4", "#474257", "#201e2c", "#685a79", "#c9c6e7"),
        "base": "M13 80 Q25 74 39 74 Q55 75 67 81 L58 84 L39 82 L22 85 Z",
        "stem": "M22 77 Q31 67 30 62 L24 64 L31 55 L27 54 L36 44 L43 41 L50 49 L49 56 L55 60 L49 61 Q50 70 60 77 L47 75 L41 79 L34 75 Z",
        "trim": "M25 76 Q33 71 39 55 M35 72 Q41 63 43 51 M43 72 L48 62",
        "heads": {
            "p": ("M33 52 Q24 45 26 36 Q28 29 36 25 L40 18 L45 26 Q52 28 53 35 L59 39 L52 41 Q51 47 45 51 Z","M29 40 Q32 33 38 31 M43 32 L48 33 M32 46 Q39 41 42 36"),
            "r": ("M25 51 L26 40 L19 42 L23 35 L18 31 L18 17 L26 19 L28 25 L33 25 L34 15 L43 15 L45 25 L50 24 L53 17 L60 15 L60 32 L55 37 L61 39 L54 41 L53 51 Z","M21 31 Q40 36 57 30 M27 42 L35 38 L32 47 M40 43 L49 38 L47 47"),
            "n": ("M19 59 Q29 49 28 41 L20 44 L26 34 L20 34 L29 26 L27 23 L37 22 L44 10 L48 20 L54 17 L52 27 L60 34 L60 42 L66 46 L62 52 L52 50 L46 43 L40 46 Q37 54 47 59 Z","M26 51 L38 36 L31 38 M33 50 L41 38 M47 31 L54 33 M53 43 L61 46"),
            "b": ("M28 51 L23 46 L18 48 L24 39 L21 39 Q24 30 32 22 L40 8 Q47 14 49 22 L39 32 L43 36 L54 25 Q61 35 56 43 L61 43 L52 50 Z","M27 43 L35 32 M32 45 L38 37 M45 46 L52 39"),
            "q": ("M28 50 L24 46 L18 47 L22 40 L16 32 L13 18 Q23 23 30 34 L28 16 Q36 19 40 29 Q42 16 49 10 L51 29 Q59 21 68 17 L62 32 L56 40 L61 44 L53 46 L50 51 Z","M20 25 L31 40 M33 23 L38 40 M47 18 L44 39 M61 25 L51 39 M31 45 L40 48 L51 44"),
            "k": ("M27 51 L21 46 L17 47 L21 40 L15 29 L21 32 L19 20 L27 22 L33 29 L31 18 L37 21 L37 14 L32 13 L32 9 L37 9 L38 3 L43 3 L43 9 L48 9 L48 13 L43 14 L44 21 L50 17 L48 29 L55 22 L62 20 L59 32 L65 29 L58 41 L61 45 L54 46 L51 50 Z","M22 29 L32 39 M58 28 L49 39 M40 23 V39 M27 43 Q41 48 54 42"),
        },
    },
    "coral": {
        "palette": ("#fff3db", "#efb9a5", "#983d4f", "#512942", "#a65e59", "#f2c5a4"),
        "base": "M14 80 Q19 73 26 75 Q32 72 39 75 Q46 72 52 75 Q61 71 66 80 Q61 86 54 83 Q48 87 40 83 Q31 86 25 83 Q19 85 14 80 Z",
        "stem": "M24 76 Q37 67 30 62 Q21 57 26 51 Q30 48 33 54 Q38 56 34 46 L42 42 Q47 47 47 53 Q52 48 55 51 Q60 57 51 62 Q44 68 57 76 Z",
        "trim": "M34 68 Q39 61 34 57 M44 67 Q40 60 49 55 M35 74 Q40 69 45 74",
        "heads": {
            "p": ("M34 53 Q22 48 26 40 Q24 33 30 32 Q32 28 36 30 Q36 23 41 21 Q46 24 46 30 Q54 26 54 34 Q60 39 54 45 Q51 51 45 53 Z","M31 41 Q38 39 39 30 M41 47 Q46 38 52 37"),
            "r": ("M25 53 Q27 43 23 38 L19 35 Q16 31 19 26 L19 19 Q23 15 27 19 L28 27 L33 26 L34 16 Q38 11 42 15 L45 26 L51 27 L52 19 Q58 14 60 21 L60 32 L55 39 Q51 43 55 52 Z","M22 32 Q28 29 32 34 Q37 29 41 34 Q46 29 50 34 Q54 30 58 30 M31 47 Q39 39 48 47"),
            "n": ("M24 59 Q27 49 23 43 Q19 40 22 36 Q19 31 26 30 Q24 23 32 24 Q33 18 40 22 L44 13 Q49 10 49 23 Q54 20 56 24 L53 29 Q59 32 60 40 L65 45 L63 51 Q58 54 51 48 L46 42 Q34 47 42 56 L46 59 Z","M28 47 Q28 37 37 32 M33 40 L31 33 M47 33 Q51 31 53 34 M54 44 L60 47"),
            "b": ("M30 52 Q20 49 23 42 Q17 36 23 31 Q25 23 31 23 Q37 17 39 10 Q46 13 49 22 L40 33 L44 36 L54 27 Q62 29 58 37 Q64 43 56 47 Q54 53 46 53 Z","M27 41 Q33 35 35 29 M32 46 Q41 50 52 42"),
            "q": ("M28 51 Q22 48 22 41 Q15 40 16 34 L15 23 Q17 18 21 23 L28 32 Q30 32 28 23 L28 17 Q31 12 35 18 L39 29 L43 17 Q45 9 49 13 Q53 16 49 31 L57 24 Q65 16 65 23 Q65 30 59 36 Q64 39 56 44 L52 51 Z","M23 37 Q27 34 33 42 Q39 35 45 41 Q51 35 57 35 M32 46 Q41 50 50 45"),
            "k": ("M29 51 Q22 49 23 43 Q14 40 19 34 Q14 25 23 22 Q23 17 29 19 L36 25 L37 18 L37 14 L32 14 Q29 11 32 9 L37 9 L37 5 Q40 0 43 5 L43 9 L47 9 Q51 11 48 14 L43 14 L44 25 Q49 16 55 19 Q61 20 58 26 Q66 30 61 35 Q66 41 56 44 L51 52 Z","M23 28 Q31 26 35 36 M56 28 Q48 27 45 36 M27 41 Q40 48 54 40"),
        },
    },
    "volcano": {
        "palette": ("#fff0c9", "#dbab83", "#643b40", "#302333", "#a65835", "#ffa851"),
        "base": "M12 81 L20 74 L29 75 L37 71 L52 74 L58 73 L68 80 L59 85 L44 83 L29 86 Z",
        "stem": "M22 77 L27 68 L31 65 L30 60 L35 54 L32 48 L38 43 L46 44 L49 52 L45 57 L51 63 L50 66 L58 76 L46 77 L39 80 Z",
        "trim": "M38 46 L42 54 L37 60 L42 65 L37 74 M47 59 L43 62 M25 80 L31 77 L39 80",
        "heads": {
            "p": ("M32 52 L26 46 L25 38 L30 40 Q29 28 38 20 L38 32 Q46 30 45 20 Q55 29 52 38 L56 34 Q61 46 47 53 Z","M35 47 Q34 40 40 35 Q39 43 46 39 Q46 45 42 48"),
            "r": ("M25 52 L26 40 L19 34 L20 16 L27 18 L29 25 L34 25 L35 15 L44 15 L45 25 L51 25 L53 17 L61 15 L60 34 L54 40 L54 51 Z","M22 32 L39 35 L58 31 M35 37 L42 41 L37 45 L44 50"),
            "n": ("M22 60 L28 49 L20 51 L25 41 L20 41 L28 30 L25 29 L36 22 L42 11 L45 22 L53 16 L51 26 L58 32 L60 42 L66 46 L62 53 L52 50 L45 43 L39 48 L40 54 L46 60 Z","M28 49 L37 39 L33 40 L40 30 M47 31 L54 33 M54 44 L61 47"),
            "b": ("M29 52 L23 46 L19 38 L25 39 L25 28 L33 20 L39 8 L47 16 L50 22 L38 34 L43 37 L54 26 L60 38 L56 47 L48 52 Z","M28 43 L34 39 L38 43 L47 40 L53 43 M30 32 L35 26"),
            "q": ("M27 51 L22 42 L18 39 L15 20 L28 32 L27 17 L36 25 L42 9 L47 27 L56 13 L53 32 L66 19 L61 39 L56 41 L52 51 Z","M18 24 L33 42 L29 25 M42 17 L39 34 L45 38 M62 26 L53 39 M26 43 L37 46 L42 42 L53 45"),
            "k": ("M26 52 L21 44 L17 38 L20 27 L17 19 L28 22 L34 28 L33 17 L38 20 L38 14 L33 13 L33 8 L38 8 L38 3 L43 3 L43 8 L48 8 L47 13 L43 14 L43 21 L49 16 L47 28 L56 20 L63 18 L59 29 L63 37 L57 45 L52 52 Z","M24 28 L35 36 L30 40 L41 42 L37 47 M57 26 L47 35 L51 38 L46 41"),
        },
    },
    "scroll": {
        "palette": ("#fff5d8", "#e8cf9e", "#55493c", "#2c2926", "#866343", "#f1dda7"),
        "base": "M14 80 Q26 73 48 75 L59 73 Q70 75 62 81 Q55 86 36 82 Q24 80 14 84 Z",
        "stem": "M22 77 Q36 70 35 63 Q35 57 31 56 Q25 55 27 50 Q29 45 35 47 Q40 48 42 41 Q48 44 48 50 Q48 55 44 61 Q41 69 58 75 L47 79 L35 76 Z",
        "trim": "M29 74 Q42 68 40 58 M44 48 Q43 55 36 54 M34 80 Q45 76 56 79",
        "heads": {
            "p": ("M31 50 Q21 42 27 33 Q31 27 39 27 Q45 24 42 19 Q50 21 47 28 Q58 30 55 40 Q53 48 44 52 Z","M29 40 Q32 30 42 32 M35 46 Q46 47 51 39"),
            "r": ("M25 52 Q30 43 26 39 Q16 40 18 33 L20 18 L26 16 L29 25 L33 23 L35 16 L42 14 L45 24 L50 23 L52 17 L60 15 L59 30 Q64 33 58 37 L54 40 Q50 44 54 50 Z","M22 31 Q35 34 54 28 M29 40 Q38 40 52 35 M34 48 Q34 41 45 41"),
            "n": ("M20 60 Q30 52 27 46 Q17 43 23 31 Q27 23 38 23 Q43 21 44 12 Q50 14 47 24 Q53 19 55 21 L53 27 Q60 31 58 40 L66 45 Q67 52 59 52 Q52 50 46 43 Q37 45 39 53 L47 58 Z","M27 40 Q29 30 39 28 M26 50 Q32 46 35 39 M49 32 Q52 30 54 33"),
            "b": ("M29 51 Q18 45 23 36 Q27 27 35 23 Q41 19 40 9 Q48 13 50 21 L38 34 L43 37 L54 26 Q64 38 53 48 Q47 54 38 52 Z","M27 42 Q28 34 36 30 M31 47 Q42 51 53 42"),
            "q": ("M27 50 Q23 45 21 38 Q16 30 15 21 Q23 24 29 33 Q33 28 30 16 Q37 19 40 27 Q47 23 48 11 Q55 18 51 31 Q59 28 66 19 Q66 29 59 37 Q56 44 52 49 Q40 54 27 50 Z","M24 36 Q33 42 39 34 Q46 41 58 33 M29 44 Q41 48 52 41"),
            "k": ("M28 51 Q21 46 23 39 Q15 35 19 25 Q21 18 29 17 Q25 26 33 28 Q38 28 38 20 L38 15 L32 15 L32 10 L38 10 L38 4 L43 3 L43 9 L48 8 L48 13 L43 14 L43 24 Q44 28 50 25 Q55 22 53 16 Q64 17 62 28 Q61 34 56 39 Q57 46 51 50 Z","M22 30 Q28 35 35 32 M57 29 Q53 34 46 33 M27 42 Q40 48 54 40"),
        },
    },
    "orchid": {
        "palette": ("#fff0e9", "#dbadca", "#745172", "#36263e", "#965e7a", "#f3c9d8"),
        "base": "M14 79 Q19 73 30 75 Q37 70 42 75 Q53 71 65 79 Q61 85 52 82 Q43 87 34 83 Q21 85 14 79 Z",
        "stem": "M22 77 Q35 74 36 62 Q26 64 23 55 Q31 53 36 58 Q32 48 39 43 Q46 42 47 50 Q48 55 42 60 Q50 54 56 56 Q55 65 44 65 Q43 73 59 76 L47 80 L37 76 Z",
        "trim": "M28 58 Q36 60 39 67 M41 65 Q46 60 52 59 M31 76 Q39 70 45 74",
        "heads": {
            "p": ("M34 51 Q22 51 22 41 Q23 35 30 36 Q24 27 30 24 Q36 21 40 29 Q43 20 49 23 Q54 25 50 36 Q57 32 59 38 Q62 47 51 51 Q43 56 34 51 Z","M28 41 Q34 40 38 46 M33 29 Q38 33 40 41 M48 30 L43 40 M54 40 L46 45"),
            "r": ("M25 52 Q29 44 25 38 L21 35 L18 21 L24 17 L28 25 L33 24 L34 16 L42 14 L46 24 L51 24 L54 17 L61 19 L59 34 L54 39 Q50 45 54 51 Z","M22 32 Q31 36 39 30 Q49 36 57 30 M32 48 Q34 39 41 39 Q49 40 49 47"),
            "n": ("M22 59 Q29 49 25 43 Q19 36 24 32 Q21 26 27 24 Q32 21 36 24 L43 12 L48 21 L54 19 L53 28 Q60 33 60 42 L66 47 L61 53 L52 49 L46 42 Q37 45 40 53 L46 59 Z","M29 47 Q27 38 35 34 Q30 29 34 27 M46 31 Q51 29 54 33 M53 43 L60 47"),
            "b": ("M28 51 Q18 47 23 38 Q23 29 31 23 Q38 16 40 9 Q47 14 49 22 L39 34 L44 37 L54 25 Q61 33 57 39 Q63 45 55 48 Q51 55 42 51 Z","M26 42 Q31 35 36 33 M32 46 Q43 51 53 42"),
            "q": ("M28 50 Q19 47 20 39 Q11 29 17 22 Q23 19 28 32 Q23 18 31 16 Q37 16 40 29 Q42 16 48 12 Q55 15 51 30 Q59 18 65 21 Q69 29 59 39 Q60 46 52 50 Z","M21 29 Q29 31 33 41 M33 21 Q37 29 39 39 M48 18 L44 39 M59 28 Q51 33 48 41 M30 45 Q41 48 51 44"),
            "k": ("M28 51 Q19 47 21 39 Q13 32 20 24 Q20 16 28 18 Q34 19 36 28 L38 19 L38 14 L32 14 L32 9 L38 9 L38 4 L43 3 L43 9 L48 9 L48 14 L43 14 L43 26 Q49 15 56 18 Q63 21 59 27 Q67 34 58 41 Q58 49 51 51 Z","M23 28 Q30 25 35 36 M56 26 Q49 29 45 36 M26 41 Q41 48 54 41 M39 38 L41 32 L43 38"),
        },
    },
    "fan": {
        "palette": ("#fff3da", "#dbb98d", "#66445c", "#372a42", "#a15e43", "#f1c997"),
        "base": "M13 79 L21 74 Q31 76 40 73 Q49 76 59 74 L66 79 Q42 88 13 79 Z",
        "stem": "M23 76 Q31 70 34 61 L24 50 Q27 44 34 46 L40 42 L46 45 L55 47 L57 51 L46 61 Q48 70 58 76 L42 79 Z",
        "trim": "M28 50 L39 59 L34 48 M40 57 L41 46 M44 58 L52 50 M35 71 L40 63 L45 71",
        "heads": {
            "p": ("M35 52 L23 42 Q23 33 30 30 Q32 25 39 24 Q46 24 51 29 Q58 31 58 40 L45 53 Z","M27 37 L39 48 L33 31 M40 27 V46 M46 47 L53 34"),
            "r": ("M25 52 L26 41 L20 35 L17 19 L24 16 L29 25 L33 23 L32 16 L41 14 L45 23 L50 22 L53 15 L61 17 L59 34 L53 40 L54 51 Z","M21 32 L39 37 L57 31 M27 38 L40 47 L53 38 M32 39 L39 44 L46 38"),
            "n": ("M22 59 Q25 51 25 46 L19 44 L22 35 L18 33 L25 26 L26 21 L36 22 L42 11 L46 22 L53 16 L52 28 Q59 32 59 41 L66 46 L62 53 L51 50 L46 43 Q37 46 41 54 L46 59 Z","M24 32 L32 39 L27 26 M23 41 L32 42 M27 50 L37 37 M47 32 L54 34"),
            "b": ("M30 52 L21 43 Q18 35 27 26 L40 9 L50 22 L39 34 L43 37 L54 26 Q63 35 58 42 L50 51 Z","M24 38 L35 46 L31 32 M39 46 L41 40 M46 47 L55 37"),
            "q": ("M29 52 L18 38 L13 25 L19 19 L28 28 L30 15 L38 22 L41 8 L46 23 L53 14 L53 28 L63 18 L68 24 L61 39 L51 51 Z","M18 26 L34 42 L31 19 M40 20 V44 M53 21 L46 42 L63 24 M25 41 Q41 50 57 40"),
            "k": ("M29 52 L19 41 L15 28 L20 20 L29 18 L36 22 L37 15 L32 14 L32 9 L37 9 L37 4 L43 4 L43 9 L48 9 L48 14 L43 15 L44 22 L52 17 L61 21 L65 29 L59 41 L51 51 Z","M19 28 L34 42 L29 23 M40 22 V42 M52 22 L46 42 L61 26 M26 42 Q40 48 55 41"),
        },
    },
    "glyph": {
        "palette": ("#f4e9ce", "#c3b99a", "#555858", "#292c34", "#79745c", "#d5d6b4"),
        "base": "M14 78 L20 74 H35 L39 71 L45 74 H59 L66 79 L62 84 H19 Z",
        "stem": "M21 76 L30 67 L30 62 L34 60 L32 50 L36 43 L45 43 L49 51 L47 60 L51 63 L51 68 L59 76 L50 78 L40 75 L30 79 Z",
        "trim": "M36 54 H44 V59 H38 V67 H45 M27 78 H34 M47 79 H55",
        "heads": {
            "p": ("M32 52 L25 45 L25 32 L32 25 L40 21 L49 26 L55 33 L55 44 L47 52 Z","M34 32 H45 V38 H38 V45 H46"),
            "r": ("M25 52 L26 41 L20 37 L19 18 L27 17 L28 25 H34 L35 15 H44 L45 25 H51 L52 17 H60 L60 36 L54 40 V52 Z","M23 32 H56 M32 47 V39 H47 V43 H38 V47"),
            "n": ("M22 59 L27 50 L22 46 L23 34 L29 27 L38 23 L43 11 L48 21 L54 18 L52 28 L58 32 L61 41 L66 46 L62 53 L52 50 L46 42 L40 46 L40 54 L46 59 Z","M27 47 V37 L32 32 H39 L35 38 V42 H31 M47 32 H53 V35 M56 45 H61"),
            "b": ("M29 52 L23 45 L22 35 L28 26 L39 10 L44 14 L50 22 L39 34 L43 37 L54 26 L60 35 L58 45 L50 52 Z","M27 42 H34 V45 H44 V42 H52 M30 32 L34 27"),
            "q": ("M27 51 L22 42 L17 36 L14 22 L23 24 L29 31 L28 17 L33 16 L40 26 L44 10 L49 12 L51 26 L58 17 L62 18 L61 29 L67 23 L64 36 L57 43 L53 51 Z","M24 35 L32 40 H37 V36 H44 V40 H49 L57 35 M31 45 H49"),
            "k": ("M27 52 L21 44 L18 32 L21 23 L28 18 L34 20 L37 23 L37 15 H32 V10 H37 V4 H43 V10 H48 V15 H43 V23 L49 18 L55 19 L61 25 L62 34 L58 44 L52 51 Z","M23 29 H31 V35 H36 M56 28 H49 V35 H45 M28 42 H36 V45 H45 V42 H53"),
        },
    },
}


# Draw absolute M/L/Q/C/Z commands to polygonal contours. Curves are sampled
# more densely for long segments, then downsampled once after compositing.
def contours(path):
    tokens = iter(re.findall(r"[MLQCZ]|-?\d+(?:\.\d+)?", path))
    result, line = [], []
    point = (0, 0)

    def pair():
        return (float(next(tokens)), float(next(tokens)))

    for command in tokens:
        if command == "M":
            if line:
                result.append(line)
            point = pair()
            line = [point]
        elif command == "Z":
            if line:
                line.append(line[0])
                point = line[0]
        elif command == "L":
            point = pair()
            line.append(point)
        elif command in ("Q", "C"):
            controls = [point, pair(), pair()]
            if command == "C":
                controls.append(pair())
            length = sum(abs(b[0]-a[0])+abs(b[1]-a[1]) for a,b in zip(controls,controls[1:]))
            steps = max(7,ceil(length/2))
            for step in range(1, steps+1):
                points = controls
                t = step/steps
                while len(points) > 1:
                    points = [(x+(u-x)*t, y+(v-y)*t) for (x,y),(u,v) in zip(points,points[1:])]
                line.append(points[0])
            point = controls[-1]
        else:
            raise ValueError(f"Unknown drawing command {command}")
    if line:
        result.append(line)
    return [[(round(x*SCALE),round(y*SCALE)) for x,y in line] for line in result]


def expand_axes(path):
    # H and V shorten the stepped engraving patterns in the source data.
    tokens = iter(re.findall(r"[MLQCHVZ]|-?\d+(?:\.\d+)?",path))
    out, x, y, start = [], 0., 0., (0.,0.)
    for op in tokens:
        if op == "H":
            x = float(next(tokens)); out.extend(("L",str(x),str(y)))
        elif op == "V":
            y = float(next(tokens)); out.extend(("L",str(x),str(y)))
        elif op == "Z":
            x,y = start;out.append(op)
        else:
            count = {"M":2,"L":2,"Q":4,"C":6}[op]
            args = [next(tokens) for _ in range(count)]
            x,y = map(float,args[-2:])
            if op == "M":
                start = (x,y)
            out.append(op);out.extend(args)
    return " ".join(out)


def draw_lines(draw, points, color, width):
    for line in points:
        draw.line(line, fill=color, width=round(width*SCALE), joint="curve")


def pigment(colors, white):
    light,dark = [ImageColor.getrgb(c) for c in (colors[:2] if white else colors[2:4])]
    # A diagonal highlight gives pale and dark pieces the same light direction.
    ramp = []
    for i in range(sum(SIZE)):
        t = 0.22 + 0.69*(.5-.5*sin(2*pi*(i/sum(SIZE)+.06)))
        ramp.append(tuple(round(a*(1-t)+b*t) for a,b in zip(light,dark)))
    paint = Image.new("RGB",SIZE)
    paint.putdata([ramp[x+y] for y in range(SIZE[1]) for x in range(SIZE[0])])
    return paint


def render(art, role, white, paint):
    image = Image.new("RGBA",SIZE)
    draw = ImageDraw.Draw(image)
    colors = art["palette"]
    outline = "#483b40" if white else "#f1dfc2"
    ink = colors[4] if white else colors[5]
    head, engraving = art["heads"][role]

    def enamel(path):
        shape = contours(expand_axes(path))
        mask = Image.new("L",SIZE)
        mask_draw = ImageDraw.Draw(mask)
        for loop in shape:
            mask_draw.polygon(loop,fill=255)
        image.paste(paint,mask=mask)
        draw_lines(draw,shape,outline,1.9)

    def etch(path,width):
        draw_lines(draw,contours(expand_axes(path)),ink,width)

    enamel(art["stem"])
    etch(art["trim"],1.45)
    enamel(head)
    etch(engraving,1.55)
    enamel(art["base"])
    # A short inset line follows the weighting of the plinth on small squares.
    etch("M23 80 Q38 83 56 80",.8)
    return image.resize(EXPORT,Image.Resampling.LANCZOS)


def main():
    for name, art in THEMES.items():
        destination = ROOT/"assets"/"pieces2d"/("ink-"+name)/"v1"
        destination.mkdir(parents=True,exist_ok=True)
        for side in ("w","b"):
            paint = pigment(art["palette"],side=="w")
            for role in ("p","n","b","r","q","k"):
                picture = render(art,role,side=="w",paint=paint)
                picture.save(destination/f"{side}{role}.webp","WEBP",lossless=True,quality=100,method=6,exact=True)


if __name__ == "__main__":
    main()
