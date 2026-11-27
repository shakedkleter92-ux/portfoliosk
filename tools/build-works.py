#!/usr/bin/env python3
"""
Builds works/works.js from the folders inside works/.

  works/
    01-wear/              <- one folder = one work.

Order on the site = the number at the start of each folder name (01 first).
      info.txt            <- title, year, category, description, credits, links, videos
      hero.jpg            <- the image shown in the grid on the home page
      01-something.jpg    <- everything else is shown inside the work, in file-name order
      02-other.png

Delete a folder -> the work disappears. Add a folder -> it appears.
Folders starting with "_" (like _template) are ignored.

Run:  python3 tools/build-works.py
(The local server, tools/serve.py, runs it on every refresh.)
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORKS_DIR = ROOT / 'works'
OUTPUT = WORKS_DIR / 'works.js'

IMAGE_EXT = {'.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif'}
VIDEO_EXT = {'.mp4', '.webm'}  # .mov often won't play in browsers: upload it to Vimeo instead

# accepted spellings for the category line
CATEGORY_NAMES = {
    'visual': 'visual', 'visual design': 'visual',
    'digital': 'digital', 'digital & interactive': 'digital', 'digital & interactive design': 'digital',
    'digital and interactive': 'digital', 'interactive': 'digital',
    'creative': 'creative', 'creative technology': 'creative', 'creative tech': 'creative',
}

SINGLE_KEYS = {'title', 'year', 'category', 'role', 'featured'}
BLOCK_KEYS = {'description', 'process', 'credits', 'links', 'videos'}


def natural_key(name):
    """'2.jpg' before '10.jpg'."""
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r'(\d+)', name)]


def parse_info(text):
    """Reads info.txt: 'key: value' lines, plus blocks (description:, credits:, ...)
    whose content is every line until the next key. Lines starting with # are ignored."""
    data = {k: [] for k in BLOCK_KEYS}
    current = None
    for raw in text.splitlines():
        line = raw.rstrip()
        if line.lstrip().startswith('#'):
            continue
        m = re.match(r'^([A-Za-z]+)\s*:\s*(.*)$', line)
        key = m.group(1).lower() if m else None
        if key in SINGLE_KEYS:
            data[key] = m.group(2).strip()
            current = None
        elif key in BLOCK_KEYS:
            current = key
            if m.group(2).strip():
                data[key].append(m.group(2).strip())
        elif current:
            data[current].append(line)
    return data


def pairs(lines):
    """'Label: value' lines -> {label: value} (splits on the first ': ')."""
    out = {}
    for line in lines:
        if ': ' in line:
            k, v = line.split(': ', 1)
            out[k.strip()] = v.strip()
    return out


def paragraph(lines):
    return '\n'.join(lines).strip()


def build():
    works, problems = [], []

    folders = sorted((p for p in WORKS_DIR.iterdir() if p.is_dir() and not p.name.startswith(('.', '_'))),
                     key=lambda p: natural_key(p.name))

    for folder in folders:
        info_file = folder / 'info.txt'
        if not info_file.exists():
            problems.append(f'{folder.name}: no info.txt — skipped')
            continue
        info = parse_info(info_file.read_text(encoding='utf-8'))

        category = CATEGORY_NAMES.get(str(info.get('category', '')).strip().lower())
        if not category:
            problems.append(f'{folder.name}: category "{info.get("category", "")}" not recognised '
                            '(use Visual Design / Digital & Interactive / Creative Technology) — skipped')
            continue

        path = lambda name: f'works/{folder.name}/{name}'
        files = sorted((f.name for f in folder.iterdir() if f.is_file()), key=natural_key)

        # hero = any image whose name starts with "hero"
        hero = next((f for f in files if f.lower().startswith('hero') and Path(f).suffix.lower() in IMAGE_EXT), None)

        # inner media: every other image / video, in file-name order
        media = [path(f) for f in files
                 if f != hero and Path(f).suffix.lower() in IMAGE_EXT | VIDEO_EXT]

        # vimeo videos from info.txt: "3 https://vimeo.com/123" puts the video 3rd
        placed = []
        for line in info['videos']:
            m = re.match(r'^\s*(?:(\d+)\s*[:.)-]?\s+)?(\S*vimeo\.com\S*?(\d{6,})\S*)\s*$', line)
            if not m:
                if line.strip():
                    problems.append(f'{folder.name}: video line not understood: "{line.strip()}"')
                continue
            placed.append((int(m.group(1)) if m.group(1) else 0, m.group(3)))
        for pos, vid in sorted(placed, key=lambda x: x[0]):
            media.insert(max(0, min(pos - 1, len(media))) if pos else 0, {'vimeo': vid})

        if not hero:
            first = next((m for m in media if isinstance(m, str) and Path(m).suffix.lower() in IMAGE_EXT), None)
            hero_path = first
            if media:
                problems.append(f'{folder.name}: no hero image — using the first image in the grid')
        else:
            hero_path = path(hero)

        slug = re.sub(r'^\d+[-_ ]*', '', folder.name).lower().replace(' ', '-') or folder.name

        works.append({
            'slug': slug,
            'category': category,
            'featured': str(info.get('featured', '')).lower() in {'yes', 'true', '1'},
            'title': info.get('title') or slug,
            'year': info.get('year', ''),
            'role': info.get('role', ''),
            'desc': paragraph(info['description']),
            'process': paragraph(info['process']),
            'credits': pairs(info['credits']),
            'links': pairs(info['links']),
            'thumb': hero_path,
            'media': media,
        })

    header = ('// GENERATED by tools/build-works.py from the folders in works/.\n'
              '// Do not edit this file: edit works/<folder>/info.txt instead.\n')
    OUTPUT.write_text(header + 'window.WORKS = ' + json.dumps(works, indent=2, ensure_ascii=False) + ';\n',
                      encoding='utf-8')
    return works, problems


if __name__ == '__main__':
    works, problems = build()
    print(f'{len(works)} works -> {OUTPUT.relative_to(ROOT)}')
    for w in works:
        print(f"  {w['slug']:<20} {w['category']:<9} {len(w['media'])} media   grid: {w['thumb']}")
    for p in problems:
        print('  ! ' + p, file=sys.stderr)
