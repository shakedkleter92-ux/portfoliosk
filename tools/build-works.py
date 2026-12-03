#!/usr/bin/env python3
"""
Builds works/works.js from the folders inside works/.

  works/
    Visual Design/                  <- category folder (its name = the category)
      01-wear/                      <- one folder = one work
        info.txt                    <- optional: title, year, description, credits, links, videos
        hero.jpg / hero.mp4         <- the cover on the home page (any image or video called hero)
        01-something.jpg            <- everything else is shown inside the work, in file-name order
        more/02-other.png           <- sub-folders are included too

Order on the site = the number at the start of each folder name (01 first).
No info.txt -> the title comes from the folder name.
No hero -> the first image (or video) is the cover.

Delete a folder -> the work disappears. Add a folder -> it appears.
Folders starting with "_" (like _template) are ignored.

Run:  python3 tools/build-works.py
(The local server, tools/serve.py, runs it on every refresh.)
"""

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORKS_DIR = ROOT / 'works'
OUTPUT = WORKS_DIR / 'works.js'

IMAGE_EXT = {'.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.svg'}
VIDEO_EXT = {'.mp4', '.webm'}  # .mov often won't play in browsers: export as .mp4 or upload to Vimeo
THUMBS_DIR = WORKS_DIR / '_thumbs'
THUMB_SIZE = 1200  # longest side of the home-page covers, in pixels
COVER_CLIPS = 6    # most video clips a cover plays in turn
WEB_DIR = WORKS_DIR / '_web'   # light copies of every image/video: what the site shows (and what goes to GitHub)
WEB_IMAGE = 2000               # longest side of web images, in pixels

# accepted spellings for the category line
CATEGORY_NAMES = {
    'visual': 'visual', 'visual design': 'visual',
    'digital': 'digital', 'digital & interactive': 'digital', 'digital & interactive design': 'digital',
    'digital and interactive': 'digital', 'interactive': 'digital',
    'creative': 'creative', 'creative technology': 'creative', 'creative tech': 'creative',
}

SINGLE_KEYS = {'title', 'year', 'category', 'role', 'featured', 'split', 'lead', 'cover', 'boxed', 'mute', 'clipstart'}
BLOCK_KEYS = {'description', 'process', 'credits', 'links', 'videos', 'captions', 'groups'}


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


def tag(src):
    """A short, stable id for an original file (from its path inside works/)."""
    import hashlib
    return hashlib.md5(src.relative_to(WORKS_DIR).as_posix().encode('utf-8')).hexdigest()[:8]


def fresh(out, src):
    """A copy is up to date only if it carries its original's exact timestamp, so replacing a
    file - even with an older one under the same name - always makes a new copy."""
    return out.exists() and abs(out.stat().st_mtime - src.stat().st_mtime) < 1


def stamp(out, src):
    """Give a new copy its original's timestamp (see fresh)."""
    t = src.stat().st_mtime
    os.utime(out, (t, t))


def make_thumb(src, slug):
    """Small copy of an image cover for the home page (macOS 'sips'). Falls back to the original."""
    THUMBS_DIR.mkdir(exist_ok=True)
    if src.suffix.lower() == '.svg':      # vector: light already, used as it is
        return web_copy(src)
    out = THUMBS_DIR / f'{slug}-{tag(src)}.jpg'
    try:
        if not fresh(out, src):
            subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '82',
                            '-Z', str(THUMB_SIZE), str(src), '--out', str(out)],
                           check=True, capture_output=True)
            stamp(out, src)
        return out.relative_to(ROOT).as_posix()
    except Exception:
        return src.relative_to(ROOT).as_posix()


def make_video_thumb(src, slug, start=0):
    """Short, small copy of a video cover for the home page (macOS 'avconvert'):
    the first 8 seconds at 640x480. Falls back to the original."""
    THUMBS_DIR.mkdir(exist_ok=True)
    out = THUMBS_DIR / (f'{slug}-{tag(src)}' + (f'-{start}' if start else '') + '.mp4')   # named after its own video, never its position
    try:
        if not fresh(out, src):
            subprocess.run(['avconvert', '-s', str(src), '-p', 'Preset640x480', '-o', str(out),
                            '--start', str(start), '--duration', '8', '--replace'], check=True, capture_output=True, timeout=300)
            stamp(out, src)
        return out.relative_to(ROOT).as_posix()
    except Exception:
        return src.relative_to(ROOT).as_posix()


def web_copy(src):
    """A light copy of an image or video for the site, at the same path under works/_web/:
    videos at 640×480 (.mp4): GitHub Pages caps a site at 1GB, images at most WEB_IMAGE px (same format; GIFs as they are).
    Made once and remade only when the original changes. Falls back to the original."""
    rel_path = src.relative_to(WORKS_DIR)
    is_video = src.suffix.lower() in VIDEO_EXT
    out = WEB_DIR / (rel_path.with_suffix('.mp4') if is_video else rel_path)
    try:
        if not fresh(out, src):
            out.parent.mkdir(parents=True, exist_ok=True)
            if is_video:
                subprocess.run(['avconvert', '-s', str(src), '-p', 'Preset640x480', '-o', str(out), '--replace'],
                               check=True, capture_output=True, timeout=1800)
            elif src.suffix.lower() in ('.gif', '.svg') or src.stat().st_size < 600_000:
                shutil.copy2(src, out)
            else:
                subprocess.run(['sips', '-Z', str(WEB_IMAGE), str(src), '--out', str(out)],
                               check=True, capture_output=True, timeout=300)
            if out.stat().st_size > src.stat().st_size:   # never heavier than the original
                shutil.copy2(src, out)
            stamp(out, src)
        return out.relative_to(ROOT).as_posix()
    except Exception:
        return src.relative_to(ROOT).as_posix()


def work_folders():
    """(folder, category or None) for every work: inside a category folder, or (old style) directly in works/."""
    visible = lambda p: p.is_dir() and not p.name.startswith(('.', '_'))
    for top in sorted(filter(visible, WORKS_DIR.iterdir()), key=lambda p: natural_key(p.name)):
        category = CATEGORY_NAMES.get(top.name.strip().lower())
        if category:
            for folder in sorted(filter(visible, top.iterdir()), key=lambda p: natural_key(p.name)):
                yield folder, category
        else:
            yield top, None


def build():
    works, problems, slugs = [], [], set()

    for folder, folder_category in work_folders():
        info_file = folder / 'info.txt'
        info = parse_info(info_file.read_text(encoding='utf-8')) if info_file.exists() else parse_info('')

        category = folder_category or CATEGORY_NAMES.get(str(info.get('category', '')).strip().lower())
        if not category:
            problems.append(f'{folder.name}: not inside a category folder '
                            '(Visual Design / Digital & Interactive Design / Creative Technology) — skipped')
            continue

        # every file, sub-folders included, in natural order
        files = sorted((f for f in folder.rglob('*') if f.is_file() and not any(
                            part.startswith(('.', '_')) for part in f.relative_to(folder).parts)),
                       key=lambda f: natural_key(f.relative_to(folder).as_posix()))
        rel = lambda f: f.relative_to(ROOT).as_posix()
        is_img = lambda f: f.suffix.lower() in IMAGE_EXT
        is_vid = lambda f: f.suffix.lower() in VIDEO_EXT

        for f in files:
            if f.suffix.lower() == '.mov' and not any(f.with_suffix(x).exists() for x in ('.mp4', '.MP4')):
                problems.append(f'{folder.name}: {f.name} is .mov — export it as .mp4 to show it')

        hero = next((f for f in files if f.stem.lower().startswith('hero') and (is_img(f) or is_vid(f))), None)

        # "split: yes" -> every image / video in the folder is a work of its own
        if str(info.get('split', '')).lower() in {'yes', 'true', '1'}:
            for f in files:
                if not (is_img(f) or is_vid(f)):
                    continue
                name = re.sub(r'^\d+[-_ ]+', '', f.stem)
                slug = re.sub(r'[^a-z0-9\u0590-\u05ff]+', '-', name.lower()).strip('-') or f.stem
                while slug in slugs:
                    slug += '-2'
                slugs.add(slug)
                # its own text: a .txt with the same name as the file (eco_ego.mp4 -> eco_ego.txt),
                # written like info.txt; anything it leaves out comes from the folder's info.txt
                own_file = f.with_suffix('.txt')
                own = parse_info(own_file.read_text(encoding='utf-8')) if own_file.exists() else parse_info('')
                pick = lambda key: own.get(key) or info.get(key, '')
                block = lambda key: own[key] or info[key]
                works.append({
                    'slug': slug, 'category': category,
                    'featured': str(own.get('featured', '')).lower() in {'yes', 'true', '1'},
                    'title': own.get('title') or name.replace('_', ' ').strip(),
                    'year': pick('year'), 'role': pick('role'),
                    'desc': paragraph(block('description')), 'process': paragraph(own['process']),
                    'credits': pairs(own['credits']), 'links': pairs(own['links']),
                    'thumb': make_thumb(f, slug) if is_img(f) else None,
                    'thumbVideo': make_video_thumb(f, slug) if is_vid(f) else None, 'thumbVimeo': None,
                    'coverClips': [make_video_thumb(f, slug)] if is_vid(f) else [], 'coverVimeos': [],
                    'clips': {web_copy(f): make_video_thumb(f, slug)} if is_vid(f) else {},
                    'media': [web_copy(f)],
                    'mute': [web_copy(f)] if str(own.get('mute') or info.get('mute', '')).strip().lower() in {'yes', 'true', 'all', '1'} else [],
                    # a split work has one item, so its captions: block is simply that item's caption
                    'captions': {'1': paragraph(own['captions'])} if paragraph(own['captions']) else {},
                })
            continue
        media = [web_copy(f) for f in files if f != hero and (is_img(f) or is_vid(f))]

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
            hero = next((f for f in files if is_img(f)), None) or next((f for f in files if is_vid(f)), None)
        if not hero and not media:
            problems.append(f'{folder.name}: empty folder — skipped')
            continue

        slug = re.sub(r'^\d+[-_ ]+', '', folder.name).lower()
        slug = re.sub(r'[^a-z0-9\u0590-\u05ff]+', '-', slug).strip('-') or folder.name
        while slug in slugs:
            slug += '-2'
        slugs.add(slug)

        default_title = re.sub(r'^\d+[-_ ]+', '', folder.name).replace('_', ' ').replace('-', ' ').strip()

        # the cover prefers something that plays: a hero video, then any video file,
        # then a Vimeo link; only then an image (the hero image, or the first one)
        # several videos: the cover plays them one after another
        # (a short clip of each, up to COVER_CLIPS, hero video first)
        thumb = thumb_video = thumb_vimeo = None
        video_files = ([hero] if hero and is_vid(hero) else []) + [f for f in files if is_vid(f) and f != hero]
        vimeos = [m['vimeo'] for m in media if isinstance(m, dict)]
        # a short, small clip of every video: the gallery squares loop these,
        # the cover plays the first COVER_CLIPS of them in turn
        # "clipstart: 18" -> the clips start at that second (for videos with a slow opening)
        clip_start = int(info['clipstart']) if str(info.get('clipstart', '')).strip().isdigit() else 0
        all_clips = [make_video_thumb(f, slug, clip_start) for f in video_files]
        gallery_clips = {web_copy(f): c for f, c in zip(video_files, all_clips) if f != hero}
        clips = all_clips[:COVER_CLIPS]

        # "cover: <vimeo link or file name>" in info.txt picks the cover: that one plays alone
        chosen = str(info.get('cover', '')).strip()
        chosen_vimeo = re.search(r'(\d{6,})', chosen).group(1) if re.search(r'vimeo\.com\S*?(\d{6,})', chosen) else None
        chosen_file = next((f for f in video_files if chosen and f.relative_to(folder).as_posix().lower() == chosen.lower()), None)
        if chosen_vimeo:
            clips, vimeos = [], [chosen_vimeo]
        elif chosen_file:
            clips = [make_video_thumb(chosen_file, slug, clip_start)]
        elif chosen:
            problems.append(f'{folder.name}: cover "{chosen}" not found')

        if clips:
            thumb_video = clips[0]
        elif vimeos:
            thumb_vimeo = vimeos[0]
        if hero and is_img(hero):
            if thumb_video:
                if web_copy(hero) not in media:   # not the cover any more: keep it in the gallery (once)
                    media.insert(0, web_copy(hero))
            else:
                thumb = make_thumb(hero, slug)   # the cover, or the still under a Vimeo cover
                if chosen and web_copy(hero) not in media:
                    media.insert(0, web_copy(hero))   # a cover was picked by hand: the hero stays in the gallery

        # "lead: yes" -> the first item sits alone in the gallery's top row;
        # "lead: <vimeo link or file name>" -> that item moves to the front and sits there
        lead_value = str(info.get('lead', '')).strip()
        lead = lead_value.lower() in {'yes', 'true', '1'}
        if lead_value and not lead:
            vid = re.search(r'vimeo\.com\S*?(\d{6,})', lead_value)
            pick = next((m for m in media if (vid and isinstance(m, dict) and m['vimeo'] == vid.group(1)) or
                         (not vid and isinstance(m, str) and m.lower().endswith('/' + lead_value.lower()))), None)
            if pick is not None:
                media.remove(pick)
                media.insert(0, pick)
                lead = True
            else:
                problems.append(f'{folder.name}: lead "{lead_value}" not found')

        # a hero image that is only the cover joins the gallery (first) if it has a caption
        if hero and is_img(hero) and web_copy(hero) not in media and any(
                ': ' in l and l.split(': ', 1)[0].strip().lower() in {hero.name.lower(), hero.relative_to(folder).as_posix().lower()}
                for l in info['captions']):
            media.insert(0, web_copy(hero))

        # "groups:" -> one line per group, items separated by commas (file names or Vimeo links).
        # Each group gets its own row(s) in the gallery, in this order; anything not
        # listed comes last, as a group of its own
        group_sizes = []
        if any(l.strip() for l in info['groups']):
            left, ordered = list(media), []
            for line in info['groups']:
                count = 0
                for ref in (r.strip() for r in line.split(',') if r.strip()):
                    vid = re.search(r'vimeo\.com\S*?(\d{6,})', ref)
                    pick = next((m for m in left if (vid and isinstance(m, dict) and m['vimeo'] == vid.group(1)) or
                                 (not vid and isinstance(m, str) and m.lower().endswith('/' + ref.lower()))), None)
                    if pick is None:
                        problems.append(f'{folder.name}: groups: "{ref}" not found')
                        continue
                    left.remove(pick)
                    ordered.append(pick)
                    count += 1
                if count:
                    group_sizes.append(count)
            if left:
                group_sizes.append(len(left))
            media = ordered + left

        # "boxed: file name" (or several, separated by commas) -> enlarged inside a black square,
        # for media whose own edges are white and would vanish into the page
        boxed = []
        for ref in (r.strip() for r in str(info.get('boxed', '')).split(',') if r.strip()):
            hit = next((m for m in media if isinstance(m, str) and m.lower().endswith('/' + ref.lower())), None)
            if hit:
                boxed.append(hit)
            else:
                problems.append(f'{folder.name}: boxed: "{ref}" not found')

        # "mute: yes" -> no sound in any of the work's videos;
        # "mute: file name, vimeo link" -> only in those
        mute = []
        mute_value = str(info.get('mute', '')).strip()
        if mute_value.lower() in {'yes', 'true', 'all', '1'}:
            mute = [m['vimeo'] if isinstance(m, dict) else m for m in media]
        else:
            for ref in (r.strip() for r in mute_value.split(',') if r.strip()):
                vid = re.search(r'vimeo\.com\S*?(\d{6,})', ref)
                hit = vid.group(1) if vid else next((m for m in media if isinstance(m, str) and m.lower().endswith('/' + ref.lower())), None)
                if hit:
                    mute.append(hit)
                else:
                    problems.append(f'{folder.name}: mute: "{ref}" not found')

        # captions: "3: text" (the 3rd image in the gallery) or "poster.png: text"
        captions = {}
        for line in info['captions']:
            if ': ' not in line:
                continue
            ref, text = (part.strip() for part in line.split(': ', 1))
            vimeo_ref = re.search(r'vimeo\.com\S*?(\d{6,})', ref)
            if vimeo_ref:   # "https://vimeo.com/123456789: text" follows the video wherever it moves
                pos = next((i for i, m in enumerate(media) if isinstance(m, dict) and m['vimeo'] == vimeo_ref.group(1)), None)
                if pos is None:
                    problems.append(f'{folder.name}: caption for "{ref}" — no such video in the gallery')
                else:
                    captions[str(pos + 1)] = text
            elif ref.isdigit():
                captions[str(int(ref))] = text
            else:
                # "poster.png" or, when two files share a name, "mockups/poster.png"
                want = ref.lower().lstrip('/')
                pos = next((i for i, m in enumerate(media) if isinstance(m, str) and
                            m.lower().endswith(f'/{want}')), None)
                if pos is None:
                    problems.append(f'{folder.name}: caption for "{ref}" — no such file in the gallery')
                else:
                    captions[str(pos + 1)] = text

        works.append({
            'slug': slug,
            'category': category,
            'featured': str(info.get('featured', '')).lower() in {'yes', 'true', '1'},
            'mute': mute,     # videos that play without sound
            'boxed': boxed,   # enlarged inside a black square
            'groups': group_sizes,   # how many items in each group (see groups: above)
            'lead': bool(lead),   # first item alone in the top row
            'title': info.get('title') or default_title,
            'year': info.get('year', ''),
            'role': info.get('role', ''),
            'desc': paragraph(info['description']),
            'process': paragraph(info['process']),
            'credits': pairs(info['credits']),
            'links': pairs(info['links']),
            'thumb': thumb,
            'thumbVideo': thumb_video,
            'thumbVimeo': thumb_vimeo,
            'coverClips': clips,
            'coverVimeos': [] if clips else vimeos,
            'clips': gallery_clips,
            'media': media,
            'captions': captions,
        })

    # tidy up: light copies and covers of files that were deleted or renamed
    used = set()
    for w in works:
        used.update(m for m in w['media'] if isinstance(m, str))
        used.update(x for x in (w['thumb'], w['thumbVideo']) if x)
        used.update(w.get('coverClips') or [])
        used.update((w.get('clips') or {}).values())
    for folder in (WEB_DIR, THUMBS_DIR):
        if folder.exists():
            for f in folder.rglob('*'):
                if f.is_file() and f.relative_to(ROOT).as_posix() not in used:
                    f.unlink()
            for d in sorted((d for d in folder.rglob('*') if d.is_dir()), key=lambda d: -len(d.parts)):
                if not any(d.iterdir()):
                    d.rmdir()

    header = ('// GENERATED by tools/build-works.py from the folders in works/.\n'
              '// Do not edit this file: edit works/<folder>/info.txt instead.\n')
    content = header + 'window.WORKS = ' + json.dumps(works, indent=2, ensure_ascii=False) + ';\n'
    OUTPUT.write_text(content, encoding='utf-8')

    # index.html loads works.js with a version made from its content, so browsers
    # (and GitHub Pages) fetch the new text as soon as anything in it changes
    import hashlib
    version = hashlib.md5(content.encode('utf-8')).hexdigest()[:8]
    index = ROOT / 'index.html'
    html = index.read_text(encoding='utf-8')
    new_html = re.sub(r'works/works\.js(\?v=[^"]*)?"', f'works/works.js?v={version}"', html)
    if new_html != html:
        index.write_text(new_html, encoding='utf-8')
    return works, problems


if __name__ == '__main__':
    works, problems = build()
    print(f'{len(works)} works -> {OUTPUT.relative_to(ROOT)}')
    for w in works:
        print(f"  {w['slug']:<20} {w['category']:<9} {len(w['media'])} media   grid: {w['thumb']}")
    for p in problems:
        print('  ! ' + p, file=sys.stderr)
