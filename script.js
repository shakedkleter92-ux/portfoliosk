// =========================================================
// SHAKED KLETTER — PORTFOLIO v8
// Views (each fits one screen): home (#), cv (#cv),
// project (#work/<slug>). Contact details live in the fixed bar at the bottom.
// =========================================================

// ---------- CATEGORIES ----------
const CATEGORIES = {
    visual: 'Visual Design',
    digital: 'Digital & Interactive Design',
    creative: 'Creative Technology'
};

// ---------- WORKS ----------
// The list of works is generated from the folders in works/ by tools/build-works.py
// (each folder = one work, details in its info.json). See README.md.
const WORKS = window.WORKS || [];

// no orphans: the last two words of every paragraph are tied together (a space that
// doesn't break), so a line never ends up holding one single word
const tidy = (text) => String(text || '').split('\n').map((line) => line.trimEnd().replace(/(\S+) +(\S+)$/,
    (_, a, b) => `${a}\u00a0${b}`.replace(/-/g, '-\u2060'))).join('\n');
WORKS.forEach((w) => {
    w.desc = tidy(w.desc);
    w.process = tidy(w.process);
    Object.keys(w.captions || {}).forEach((k) => { w.captions[k] = tidy(w.captions[k]); });
});
document.querySelectorAll('.cv-summary, .cv-item > span').forEach((node) => {
    const last = node.lastChild; // the end of the paragraph, after any inner element
    if (last && last.nodeType === 3) last.textContent = tidy(last.textContent.replace(/\s+/g, ' '));
});


// ---------- HELPERS ----------
// was the last press a finger or a mouse? Touch screens have no hover, so taps
// stand in for it (first tap shows, second tap opens / closes)
let lastPointer = 'mouse';
document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || 'mouse'; }, true);
const isTouch = () => lastPointer === 'touch' || lastPointer === 'pen';

const $ = (sel) => document.querySelector(sel);

const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'text') node.textContent = v;
        else node.setAttribute(k, v);
    }
    children.forEach((c) => node.appendChild(c));
    return node;
};

// a small red vector arrow (style.css draws it), the same on every device:
// text arrows like ↗ turn into emoji on iPhones
const arrow = (dir) => el('span', { class: `arr arr-${dir}`, 'aria-hidden': 'true' });

// encode a file path for use in src (spaces etc.)
const src = (path) => path.split('/').map(encodeURIComponent).join('/');

const isVideoFile = (path) => /\.(mp4|webm)$/i.test(path);

// vimeo thumbnail + proportions via oEmbed (cached), so info.txt only needs the link
const vimeoInfoCache = {};
function vimeoInfo(id) {
    if (!vimeoInfoCache[id]) {
        vimeoInfoCache[id] = fetch(`https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F${id}&width=240`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => ({
                thumb: (d && d.thumbnail_url) || null,
                ratio: d && d.width && d.height ? (d.height / d.width) * 100 : 56.25
            }))
            .catch(() => ({ thumb: null, ratio: 56.25 }));
    }
    return vimeoInfoCache[id];
}

// ---------- HOME: SLIDING GRID ----------
// The works sit in a grid of squares with empty places. All the time, works
// slide into the empty places, pushing the ones in line with them along.
// Picking a category brings its works to the front, into a loose grid;
// the rest sink back, out of focus, and keep sliding.

const PERSPECTIVE = 1000;      // px: how strong the depth looks
const BACK = 1700;             // px: how far the strips sink when a category is picked
const GAP = 3;                 // px between works that touch (category grid)
const CELL_GAP = 8;            // px between places in the sliding grid
const ROWS = 3;                // rows of the sliding grid
const TILT = 5;                // degrees: how far the whole grid gently leans towards the mouse
const STEP = 650;              // ms between slides
// hovering changes the sizes: the work under the mouse grows, the others step down a
// little. With no mouse on a work, the favourites (featured: yes) are the big ones
const hoverScale = (c) => {
    if (space.phone) return c === space.hovered ? space.pick.size / c.w : 1; // a phone: the tapped work grows large
    if (!space.hovered || (space.active && !c.slot)) return 1;
    if (c !== space.hovered) return 0.92;
    return c.span > 1 ? 1.12 : 1.65;
};
const TEXT_AIR = 16;           // px the works above and below a hovered work's text move away

const space = { el: null, w: 0, h: 0, rowH: 150, active: null, hovered: null, cards: [], cells: new Map(), cols: 0, rows: ROWS, nextStep: 0, raf: 0, last: 0, t: 0, rx: 0, ry: 0, mouse: null };

const rand = (a, b) => a + Math.random() * (b - a);
const mod = (n, m) => ((n % m) + m) % m;
const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
};

function buildSpace() {
    space.el = $('#space');
    // the cards live on a 3D stage at the centre of the space
    space.stage = el('div', { class: 'space-stage' });
    space.el.appendChild(space.stage);

    document.querySelectorAll('#cat-tabs button').forEach((btn) => {
        btn.addEventListener('click', () => {
            // from a work's page: back to all work, with this category picked
            if (document.body.dataset.view !== 'home') {
                space.pending = btn.dataset.category;
                location.hash = '';
                return;
            }
            selectCategory(space.active === btn.dataset.category ? null : btn.dataset.category);
        });
    });

    space.cards = WORKS.map((work) => {
        // cover: video clips play one after another; Vimeo links take turns over the still;
        // otherwise an image
        let media;
        const clips = work.coverClips && work.coverClips.length ? work.coverClips : (work.thumbVideo ? [work.thumbVideo] : []);
        const vimeos = work.coverVimeos && work.coverVimeos.length ? work.coverVimeos : (work.thumbVimeo ? [work.thumbVimeo] : []);
        if (clips.length) {
            media = clipCover(clips);
        } else if (vimeos.length) {
            media = vimeoCover(vimeos, work);
        } else if (work.thumb) {
            media = el('img', { src: src(work.thumb), alt: work.title, draggable: 'false' });
        } else {
            media = el('div', { class: 'thumb-placeholder', text: work.title });
        }

        const info = el('div', { class: 'card-info' }, [
            // title, then the year right beside it; the description straight below
            el('div', { class: 'card-info-top' }, [
                el('span', { class: 'card-info-title', text: work.title }),
                el('span', { text: work.year ? `(${work.year})` : '' })
            ]),
            el('p', { class: 'card-info-desc', text: work.desc || work.role || CATEGORIES[work.category] })
        ]);

        const node = el('a', { class: 'card', href: `#work/${work.slug}`, 'data-category': work.category, draggable: 'false' }, [
            el('div', { class: 'card-media' }, [media]),
            info
        ]);

        const card = {
            work, node, info,
            aspect: 1,
            w: 0, h: 0,
            x: 0, y: 0, z: -BACK, push: 0,   // where it is now (eased towards the target every frame)
            span: 1, vw: 0,                  // size in grid places; eased width on screen
            cell: null, slot: null,
            // its own slow drift towards and away from you
            f: [rand(0.12, 0.28), rand(0.2, 0.45)], p: [rand(0, 6.3), rand(0, 6.3)]
        };

        // real proportions once the cover is known
        const setAspect = (w, h) => {
            if (!w || !h) return;
            card.aspect = w / h;
            sizeCard(card);
            if (space.active === work.category) layoutGrid();
        };
        if (media.tagName === 'IMG') media.addEventListener('load', () => setAspect(media.naturalWidth, media.naturalHeight));
    
        // mouse: hover shows the text; touch: the first tap shows it, a second tap opens the work
        // (a phone-sized screen always works by taps, whatever the browser reports)
        node.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !space.phone) hoverCard(card); });
        node.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !space.phone && space.hovered === card) hoverCard(null); });
        node.addEventListener('click', (e) => {
            if (!(space.phone || isTouch()) || space.hovered === card) return; // second tap (or a mouse click): open the work
            e.preventDefault();
            hoverCard(card);
        });

        space.stage.appendChild(node);
        return card;
    });

    // the mouse, relative to the middle of the space; the grid leans towards it
    document.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        const r = space.el.getBoundingClientRect();
        space.mouse = { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
    });
    document.documentElement.addEventListener('mouseleave', () => { space.mouse = null; });

    // click on empty space or Esc: back to everything floating
    space.el.addEventListener('click', (e) => {
        if (e.target !== space.el) return;
        if ((space.phone || isTouch()) && space.hovered) { hoverCard(null); return; } // a tap on empty space closes the text
        if (space.active) selectCategory(null);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.body.dataset.view === 'home' && space.active) selectCategory(null);
    });

    measure();
    initGrid();
    // entrance: every work starts deep behind its place and comes forward
    cellTargets();
    space.cards.forEach((c) => { c.x = c.tx; c.y = c.ty; });
    window.addEventListener('resize', () => { measure(); initGrid(); if (space.active) layoutGrid(); });
}

// a cover that plays its clips in turn: two stacked videos, the next one waits
// loaded underneath and fades in when the current clip ends
function clipCover(clips) {
    const box = el('div', { class: 'cover-clips' });
    const make = (i) => {
        const v = el('video', { src: src(clips[i]), playsinline: '', preload: 'auto' });
        v.muted = true;
        if (clips.length === 1) v.loop = true;
        // a dropped connection would leave an empty square: try again a few times
        let tries = 0;
        v.addEventListener('error', () => {
            if (tries++ < 4) setTimeout(() => { v.load(); v.play().catch(() => {}); }, 800 * tries);
        });
        return v;
    };
    let i = 0;
    let shown = make(0);
    shown.autoplay = true;
    shown.classList.add('is-on');
    box.appendChild(shown);
    if (clips.length > 1) {
        const advance = () => {
            i = (i + 1) % clips.length;
            const next = make(i);
            box.appendChild(next);
            next.addEventListener('ended', advance);
            next.play().catch(() => {});
            next.addEventListener('playing', () => {
                next.classList.add('is-on');
                const old = shown;
                old.classList.add('is-out'); // pushed out by the next one
                shown = next;
                setTimeout(() => old.remove(), 700);
            }, { once: true });
        };
        shown.addEventListener('ended', advance);
    }
    return box;
}

// a cover that shows its Vimeo videos in turn, each zoomed to fill the square;
// a new one fades in over the old once it really plays
function vimeoCover(ids, work) {
    const box = el('div', { class: 'cover-vimeo' },
        work.thumb ? [el('img', { src: src(work.thumb), alt: work.title, draggable: 'false' })] : []);
    let i = 0;
    const show = () => {
        const id = ids[i];
        const frame = el('iframe', {
            src: `https://player.vimeo.com/video/${id}?background=1&autoplay=1&muted=1&loop=1&dnt=1`,
            allow: 'autoplay; fullscreen', tabindex: '-1', title: work.title, loading: 'lazy'
        });
        // zoom into the middle: the player gets the video's own proportions,
        // at least as wide and as tall as the square
        vimeoInfo(id).then(({ ratio }) => {
            const wide = 100 / ratio; // width ÷ height
            frame.style.width = `${Math.max(1, wide) * 100}%`;
            frame.style.height = `${Math.max(1, 1 / wide) * 100}%`;
        });
        box.appendChild(frame);
        // once it plays, earlier players are removed
        frame.addEventListener('vimeo-playing', () => {
            setTimeout(() => [...box.querySelectorAll('iframe')].filter((f) => f !== frame).forEach((f) => f.remove()), 700);
        }, { once: true });
    };
    show();
    if (ids.length > 1) {
        setInterval(() => {
            if (!box.isConnected || document.body.dataset.view !== 'home') return;
            i = (i + 1) % ids.length;
            show();
        }, 8000 + Math.random() * 3000);
    }
    return box;
}

// Vimeo covers stay hidden (their still shows) until Vimeo says the video is playing
window.addEventListener('message', (e) => {
    if (!/vimeo\.com$/.test(new URL(e.origin).hostname)) return;
    let data;
    try { data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
    const frame = [...document.querySelectorAll('.cover-vimeo iframe')].find((f) => f.contentWindow === e.source);
    if (!frame || !data) return;
    if (data.event === 'ready') {
        frame.contentWindow.postMessage(JSON.stringify({ method: 'addEventListener', value: 'playProgress' }), e.origin);
    }
    if ((data.event === 'playProgress' || data.event === 'play') && !frame.classList.contains('is-playing')) {
        frame.classList.add('is-playing');
        frame.dispatchEvent(new Event('vimeo-playing'));
    }
});

function measure() {
    const r = space.el.getBoundingClientRect();
    space.w = r.width;
    space.h = r.height;
    const tabs = $('#cat-tabs').getBoundingClientRect().height;
    // on a phone: the same air above the grid (under the tabs) as below it (over the footer)
    const air = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--page-air')) || 0;
    space.top = tabs + (air || 28);                // the grid starts under the tabs
    space.bottom = air || 24;
    const usable = space.h - space.top - space.bottom;
    // small squares: about five rows' worth of the screen height
    space.rowH = Math.round(Math.max(80, Math.min(170, (usable - GAP * 4) / 5.2)));
    space.phone = null;
    if (space.w < 600) {
        // a phone: favourites 2 x 2 here too; of a few shapes, the one with the biggest squares
        const need = space.cards.reduce((sum, c) => sum + (c.work.featured ? 4 : 1), 0);
        [5, 6, 7].forEach((cols) => {
            const rows = Math.ceil((need * 1.25) / cols);
            const unit = Math.floor(Math.min((space.w - 32 - (cols - 1) * CELL_GAP) / cols, (usable - (rows - 1) * CELL_GAP) / rows));
            if (!space.phone || unit > space.phone.unit) space.phone = { cols, rows, unit };
        });
        space.phone.unit = Math.floor(space.phone.unit * 0.91); // a little smaller than it could be: more white around
        space.rowH = space.phone.unit;
    }
    // the main grid's place. On a computer the places are smaller and favourites
    // (featured: yes) take 2 x 2 of them, so the grid has a hierarchy of sizes
    space.unit = space.rowH;
    let gridH = usable;
    if (!space.phone) {
        // white margins above and below the whole grid
        const margin = Math.round(space.h * 0.09);
        space.top = tabs + margin;
        space.bottom = margin;
        gridH = space.h - space.top - space.bottom;
    }
    space.rows = space.phone ? space.phone.rows : 6;
    space.cols = space.phone ? space.phone.cols : 0;
    space.cards.forEach((c) => { c.span = c.work.featured ? 2 : 1; });
    if (!space.phone) {
        const need = space.cards.reduce((sum, c) => sum + c.span * c.span, 0);
        space.unit = Math.floor(Math.max(40, Math.min(115, (gridH - (space.rows - 1) * CELL_GAP) / space.rows)));
        space.cols = Math.ceil((need * 1.4) / space.rows);
        // a narrow window: smaller places until all the columns fit
        space.unit = Math.min(space.unit, Math.floor((space.w - 48 - (space.cols - 1) * CELL_GAP) / space.cols));
    }
    space.cards.forEach(sizeCard);
}

function sizeCard(card) {
    // in a chosen category all works are equal; in the main grid the size follows the span
    const front = space.active && card.work.category === space.active;
    card.w = card.h = front ? space.rowH : card.span * (space.unit + CELL_GAP) - CELL_GAP; // always a square
    if (!card.vw) card.vw = card.w;
    card.info.style.width = `${space.rowH * 2}px`; // panels: twice the square's width
}

// a computer's category grid: places like the main grid's, favourites 2 x 2 among them,
// gathered in the middle with a few places left empty; another arrangement every time
function layoutSized(front) {
    const need = front.reduce((sum, c) => sum + c.span * c.span, 0);
    let rows = Math.min(space.rows, need > 14 ? 5 : 4);
    let cols = Math.min(space.cols, Math.max(4, Math.ceil((need * 1.35) / rows)));
    let unit = space.unit;
    if (space.phone) { // a phone: four columns across the screen
        cols = 4;
        rows = Math.ceil((need * 1.3) / cols);
        unit = Math.floor(Math.min((space.w - 32 - 3 * GAP) / cols, (space.h - space.top - space.bottom - (rows - 1) * GAP) / rows));
    }
    const step = unit + GAP;
    const order = shuffle(front).sort((a, b) => b.span - a.span);
    for (let attempt = 0; attempt < 80; attempt++) {
        const taken = new Set();
        const ok = order.every((card) => {
            const free = [];
            for (let r = 0; r + card.span <= rows; r++) {
                for (let c = 0; c + card.span <= cols; c++) {
                    if (covers(card, r, c).every(([i, j]) => !taken.has(key(i, j)))) free.push([r, c]);
                }
            }
            if (!free.length) return false;
            const [r, c] = free[Math.floor(Math.random() * free.length)];
            covers(card, r, c).forEach(([i, j]) => taken.add(key(i, j)));
            card.slot = { r, c };
            return true;
        });
        if (!ok) continue;
        const left = (space.w - (cols * step - GAP)) / 2;
        const top = space.top + Math.max(0, (space.h - space.top - space.bottom - (rows * step - GAP)) / 2);
        front.forEach((card) => {
            card.w = card.h = card.span * step - GAP;
            card.slot.cx = left + card.slot.c * step + card.w / 2 - space.w / 2;
            card.slot.cy = top + card.slot.r * step + card.w / 2 - space.h / 2;
        });
        return true;
    }
    front.forEach((c) => { c.slot = null; });
    return false;
}

// loose grid: rows of equal height, works dropped into random places,
// sometimes touching the previous one, sometimes stacked under it
function layoutGrid() {
    const front = space.cards.filter((c) => c.work.category === space.active);
    if (layoutSized(front)) return;
    // the chosen works gather in the middle, not out to the edges
    const areaW = Math.min(space.w - 2 * 24, space.rowH * 6.5);
    let rowH = space.rowH;
    let rows = Math.min(4, Math.max(1, Math.floor((space.h - space.top - space.bottom + GAP) / (rowH + GAP))));

    // too many works for the screen: smaller rows
    const total = () => front.reduce((sum, c) => sum + c.w + GAP, 0);
    while (total() > rows * areaW * 0.5 && space.rowH > 60) {
        space.rowH *= 0.9;
        front.forEach(sizeCard);
        rowH = space.rowH;
        rows = Math.min(4, Math.floor((space.h - space.top - space.bottom + GAP) / (rowH + GAP)));
    }

    const unit = (rowH + GAP) / 2; // half a square: works line up in columns, sometimes offset by half
    const placed = Array.from({ length: rows }, () => []);
    const fits = (row, x, w) => row >= 0 && row < rows && x >= 0 && x + w <= areaW + 0.5 &&
        placed[row].every((o) => x + w + GAP <= o.x + 0.5 || x >= o.x + o.w + GAP - 0.5);

    let prev = null;
    // favourites are placed first, and look for places near the middle and the top
    const order = shuffle(front).sort((a, b) => (b.work.featured ? 1 : 0) - (a.work.featured ? 1 : 0));
    order.forEach((card) => {
        const w = card.w;
        const tries = [];
        if (card.work.featured) {
            for (let k = 0; k < 25; k++) {
                const midX = (areaW - w) / 2 + rand(-1, 1) * areaW * 0.22;
                tries.push([Math.floor(Math.random() * Math.ceil(rows / 2)), Math.round(midX / unit) * unit]);
            }
        }
        if (prev) {
            if (Math.random() < 0.4) tries.push([prev.row, prev.x + prev.w + GAP]);             // touching, to the right
            if (Math.random() < 0.3) tries.push([prev.row + 1, prev.x + Math.round(rand(-1, 1)) * unit]); // stacked below
            if (Math.random() < 0.15) tries.push([prev.row - 1, prev.x + prev.w - w]);          // stacked above, right edges aligned
        }
        // emptiest rows first, then random places on the 12-column grid
        const order = shuffle([...Array(rows).keys()]).sort((a, b) => placed[a].length - placed[b].length);
        for (let k = 0; k < 40; k++) {
            tries.push([order[k % rows], Math.round(rand(0, Math.max(0, (areaW - w) / unit))) * unit]);
        }
        let spot = tries.find(([r, x]) => fits(r, x, w));
        if (!spot) {
            // last resort: first free gap in any row
            for (let r = 0; r < rows && !spot; r++) {
                for (let x = 0; x + w <= areaW && !spot; x += unit / 4) if (fits(r, x, w)) spot = [r, x];
            }
        }
        if (!spot) spot = [rows - 1, rand(0, areaW - w)];
        const [row, x] = spot;
        const slot = { row, x, w };
        placed[row]?.push(slot);
        card.slot = slot;
        prev = slot;
    });

    // centre the block of rows vertically in the space under the tabs
    const used = rows * (rowH + GAP) - GAP;
    const top = space.top + Math.max(0, (space.h - space.top - space.bottom - used) / 2);
    const offsetX = (space.w - areaW) / 2;
    front.forEach((card) => {
        const { row, x } = card.slot;
        card.slot.cx = offsetX + x + card.w / 2 - space.w / 2;
        card.slot.cy = top + row * (rowH + GAP) + rowH / 2 - space.h / 2;
        card.slot.left = offsetX + x;
    });
}

function selectCategory(cat) {
    space.active = cat;
    hoverCard(null);
    document.querySelectorAll('#cat-tabs button').forEach((b) => b.classList.toggle('is-active', b.dataset.category === cat));
    document.body.dataset.category = cat || '';

    measure();
    space.cards.forEach((c) => {
        c.slot = null;
        c.node.classList.toggle('is-back', !!cat && c.work.category !== cat);
        c.node.classList.toggle('is-front', !!cat && c.work.category === cat);
    });
    if (cat) layoutGrid();
}

// hover: the info panel opens beside the work (on the side with room), the grid
// holds still, any work in the panel's way slides aside (see tick), and the
// work's category lights up in the tabs
// a phone: the tapped work grows in the middle and its text opens right under it, in a panel
// across the screen above the footer. A second tap, or a swipe to the left, opens the work.
// The grid holds still meanwhile, and goes on by itself after a while
function phoneInfo(card) {
    const box = $('#phone-info');
    box.href = `#work/${card.work.slug}`;
    box.querySelector('.card-info-title').textContent = card.work.title;
    box.querySelector('.phone-info-year').textContent = card.work.year ? `(${card.work.year})` : '';
    box.querySelector('.phone-info-desc').textContent = card.work.desc || card.work.role || '';
    // the work grows in the middle of the room between the tabs and its text
    const sr = space.el.getBoundingClientRect();
    const top = $('#cat-tabs').getBoundingClientRect().bottom + 10, bottom = $('.site-footer').getBoundingClientRect().top - box.offsetHeight - 14; // where it ends up: it slides in
    space.pick = { panel: box.offsetHeight, size: Math.max(120, Math.min(space.w - 28, bottom - top)), y: (top + bottom) / 2 - sr.top - space.h / 2 };
    clearTimeout(space.release);
    space.release = setTimeout(() => hoverCard(null), 20000);
}

function hoverCard(card) {
    if (card && space.phone) phoneInfo(card); // before it counts as picked: this measures its place
    space.hovered = card;
    space.cards.forEach((c) => c.node.classList.remove('is-hovered', 'info-left', 'info-up'));
    if (!card) clearTimeout(space.release);
    space.el.classList.toggle('has-pick', !!card && !!space.phone);
    $('#phone-info').classList.toggle('is-open', !!card && !!space.phone);
    if (!card) { delete document.body.dataset.hover; return; }
    card.node.classList.add('is-hovered');
    document.body.dataset.hover = card.work.category;
    if (space.phone) return;

    // every panel: twice the square's width, the image's height. A description that
    // doesn't fit is cut with … after as many whole lines as fit (full text on the work's page)
    const info = card.info;
    info.style.width = `${space.rowH * 2}px`;
    const desc = info.querySelector('.card-info-desc');
    desc.style.webkitLineClamp = 'none';
    const lineH = parseFloat(getComputedStyle(desc).lineHeight) || 17;
    // a phone's squares are small: the panel may run below the square, onto a white backing
    const big = card.w * hoverScale(card); // the size it grows to while hovered
    const tall = space.phone ? card.h * 1.9 : big;
    info.style.height = space.phone ? `${Math.round(tall)}px` : '';
    // near the bottom of the screen it grows upward instead, clear of the footer
    const nodeR = card.node.getBoundingClientRect();
    card.node.classList.toggle('info-up', !!space.phone &&
        nodeR.top + tall > $('.site-footer').getBoundingClientRect().top - 8);
    const room = tall - info.querySelector('.card-info-top').offsetHeight - 10 - (space.phone ? 12 : 0);
    desc.style.webkitLineClamp = String(Math.max(1, Math.floor(room / lineH)));

    const left = space.w / 2 + card.x - big / 2;
    const roomRight = space.w - 14 - (left + big);
    card.node.classList.toggle('info-left', roomRight < card.info.offsetWidth + 24 && left - 14 > roomRight);
}

const key = (r, c) => `${r},${c}`;

// how far a work's middle is from where the favourites belong: the middle, near the top
function placeScore(card, r, c) {
    const half = (card.span - 1) / 2, mid = (space.cols - 1) / 2;
    return Math.abs(c + half - mid) / Math.max(1, mid) + 0.8 * ((r + half) / Math.max(1, space.rows - 1));
}

// every place a work covers when its top-left corner is at r, c
function covers(card, r, c) {
    const out = [];
    for (let i = 0; i < card.span; i++) for (let j = 0; j < card.span; j++) out.push([r + i, c + j]);
    return out;
}
const inside = (r, c) => r >= 0 && c >= 0 && r < space.rows && c < space.cols;

function initGrid() {
    // favourites first, in the best places (with a little chance); the rest anywhere left
    const order = shuffle(space.cards).sort((a, b) => (b.work.featured ? 1 : 0) - (a.work.featured ? 1 : 0));
    const spots = [];
    for (let r = 0; r < space.rows; r++) for (let c = 0; c < space.cols; c++) spots.push([r, c]);
    for (let attempt = 0; attempt < 60; attempt++) {
        space.cells = new Map();
        const ok = order.every((card) => {
            const free = shuffle(spots).filter(([r, c]) =>
                covers(card, r, c).every(([i, j]) => inside(i, j) && !space.cells.has(key(i, j))));
            if (!free.length) return false;
            if (card.work.featured) {
                const score = new Map(free.map((f) => [f, placeScore(card, f[0], f[1]) + rand(0, 0.35)]));
                free.sort((a, b) => score.get(a) - score.get(b));
            }
            const [r, c] = free[0];
            card.cell = { r, c };
            covers(card, r, c).forEach(([i, j]) => space.cells.set(key(i, j), card));
            return true;
        });
        if (ok) return;
    }
    // never fits with big works: everything one place big
    if (space.cards.some((c) => c.span > 1)) {
        space.cards.forEach((c) => { c.span = 1; sizeCard(c); });
        initGrid();
    }
}

// one slide: a work moves one place, pushing whatever is in its way, which pushes
// the next, and so on; nothing moves if any of them would leave the grid.
// A slide that carries a favourite away from the middle/top is usually passed over.
function slide() {
    const dirs = [[0, 1], [0, -1], [0, 1], [0, -1], [1, 0], [-1, 0]]; // sideways more often than up/down
    for (let tries = 0; tries < 40; tries++) {
        const [dr, dc] = dirs[Math.floor(Math.random() * dirs.length)];
        const moving = new Set([space.cards[Math.floor(Math.random() * space.cards.length)]]);
        let blocked = false;
        moving.forEach((card) => { // a Set also visits what is added while going through it
            covers(card, card.cell.r + dr, card.cell.c + dc).forEach(([r, c]) => {
                if (!inside(r, c)) blocked = true;
                else if (space.cells.has(key(r, c))) moving.add(space.cells.get(key(r, c)));
            });
        });
        if (blocked) continue;

        const line = [...moving];
        const drift = line.filter((card) => card.work.featured).reduce((sum, card) =>
            sum + placeScore(card, card.cell.r + dr, card.cell.c + dc) - placeScore(card, card.cell.r, card.cell.c), 0);
        if (drift > 0 && Math.random() < 0.85) continue;      // away from the middle: mostly not

        line.forEach((card) => covers(card, card.cell.r, card.cell.c).forEach(([r, c]) => space.cells.delete(key(r, c))));
        line.forEach((card) => {
            card.cell = { r: card.cell.r + dr, c: card.cell.c + dc };
            covers(card, card.cell.r, card.cell.c).forEach(([r, c]) => space.cells.set(key(r, c), card));
        });
        return;
    }
}

// grid place -> position (centre of the space = 0,0)
function cellTargets() {
    const w = space.unit, step = w + CELL_GAP;
    const left = (space.w - (space.cols * step - CELL_GAP)) / 2;
    const top = space.top + Math.max(0, (space.h - space.top - space.bottom - (space.rows * step - CELL_GAP)) / 2);
    space.cards.forEach((c) => {
        const half = (c.span * step - CELL_GAP) / 2;
        c.tx = left + c.cell.c * step + half - space.w / 2;
        c.ty = top + c.cell.r * step + half - space.h / 2;
    });
}

// one frame: work out every target, make room for the hovered panel, ease, project
function tick(now) {
    const dt = Math.min(0.05, (now - (space.last || now)) / 1000);
    space.last = now;
    const ease = 1 - Math.exp(-dt * 6);

    // slide every STEP ms, sometimes two at once; hold still while a work is hovered
    if (!space.hovered && now >= space.nextStep) {
        slide();
        if (Math.random() < 0.35) slide();
        space.nextStep = now + STEP * rand(0.7, 1.3);
    }
    cellTargets();

    space.cards.forEach((c) => {
        if (c.slot) { c.tx = c.slot.cx; c.ty = c.slot.cy; c.tz = 0; }
        else c.tz = space.active ? -BACK : 0;
        c.push = 0;
        c.lift = 0;
    });
    // the text comes up from below and pushes the whole grid up, the tapped work grows to the middle
    if (space.phone && space.hovered) { space.cards.forEach((c) => { if (c !== space.hovered) c.lift = -space.pick.panel; }); space.hovered.tx = 0; space.hovered.ty = space.pick.y; space.hovered.tz = 0; }

    // the hovered work's panel needs room: everything on that side of its row
    // slides together, just far enough that nothing covers the panel or the work
    const h = space.phone ? null : space.hovered; // a phone's text has its own panel
    if (h) {
        const G = h.w * hoverScale(h), grow = (G - h.w) / 2; // its size while hovered; how far each edge moves out
        const infoW = h.info.offsetWidth + 24 + 72; // 24px before the panel, 72px after it
        const toLeft = h.node.classList.contains('info-left');
        const level = (o) => o !== h && o.tz === h.tz;
        // do two works share any height? (works come in different sizes)
        const beside = (a, b) => Math.abs(a.ty - b.ty) < (a.h + b.h) / 2 - 1;
        // everything on one side of the work that has to move with it: what is level with
        // it, and whatever those would bump into further out
        const sideOf = (dir) => {
            const set = new Set([h]);
            set.forEach((a) => space.cards.forEach((o) => {
                if (level(o) && beside(a, o) && (o.tx - a.tx) * dir > 0) set.add(o);
            }));
            set.delete(h);
            return [...set];
        };
        const dir = toLeft ? -1 : 1;

        // no room for the whole panel on its side of the screen (a work near the middle
        // of a phone): the work and its row step away from that edge, just far enough
        const margin = 14, panelW = h.info.offsetWidth;
        const screenLeft = space.w / 2 + h.tx - G / 2;
        let self = 0;
        if (toLeft) self = Math.max(0, margin + panelW + 24 - screenLeft);
        else self = -Math.max(0, screenLeft + G + 24 + panelW - (space.w - margin));
        h.push = self;
        sideOf(-dir).forEach((o) => { o.push = self - dir * grow; });

        const hl = h.tx - G / 2 + self;
        const side = sideOf(dir);
        let shift = 0;
        side.filter((o) => beside(h, o)).forEach((o) => {
            const ol = o.tx - o.w / 2, or = ol + o.w;
            shift = Math.max(shift, toLeft ? or - (hl - infoW) : (hl + G + infoW) - ol);
        });
        side.forEach((o) => { o.push = dir * shift; });

        // room above and below: the works over it rise and those under it sink, by what it
        // grew plus some air for the text; near an edge it grows inwards instead
        if (!space.phone) {
            const topEdge = $('#cat-tabs').offsetHeight + 12 - space.h / 2, bottomEdge = space.h / 2 - 12;
            h.lift = Math.max(0, topEdge - (h.ty - G / 2)) - Math.max(0, h.ty + G / 2 - bottomEdge);
            space.cards.forEach((o) => {
                if (level(o) && !beside(h, o)) o.lift = Math.sign(o.ty - h.ty) * (grow + TEXT_AIR) + h.lift;
            });
        }
    }

    // the whole grid floats: it tilts slowly, and every work drifts nearer and further.
    // Hovering, or a chosen category, lets the front settle flat so it reads clearly.
    // On a phone everything is close together, so it floats much less and nothing overlaps
    const calm = space.hovered || space.active ? 0 : (space.phone ? 0.12 : 1);
    space.t += dt;
    const t = space.t;
    const tiltEase = calm ? ease * 0.5 : ease * 1.5; // settles quickly on hover
    // the whole grid, as one piece, also leans gently towards the mouse (hovering included)
    const m = space.mouse || { x: 0, y: 0 };
    const lookY = Math.max(-1, Math.min(1, m.x / (space.w / 2))) * TILT;
    const lookX = -Math.max(-1, Math.min(1, m.y / (space.h / 2))) * TILT;
    space.ry += (calm * 7 * Math.sin(t * 0.11) + lookY - space.ry) * tiltEase;
    space.rx += (calm * 4 * Math.sin(t * 0.083 + 1.3) + lookX - space.rx) * tiltEase;
    space.stage.style.transform = `rotateX(${space.rx.toFixed(3)}deg) rotateY(${space.ry.toFixed(3)}deg)`;

    space.cards.forEach((c) => {
        const back = c.tz < 0;
        const drift = (back ? 1 : calm) * // how far it floats
            (130 * Math.sin(t * c.f[0] + c.p[0]) * 0.7 + 130 * Math.sin(t * c.f[1] + c.p[1]) * 0.3);
        // sunk works spread wider so they still fill the screen behind the grid
        const spread = back ? (PERSPECTIVE - c.tz) / PERSPECTIVE : 1;
        const tx = (c.tx + c.push) * spread;
        const ty = (c.ty + c.lift) * spread;
        // hovered: that work sits at its exact size and the others step back a touch, so
        // nothing covers its text; a chosen category's grid also sits at exact size
        let tz;
        if (back) tz = c.tz + drift;
        else if (space.hovered) tz = space.hovered === c ? 0 : -40;
        else tz = space.active ? 0 : drift - 120;
        c.x += (tx - c.x) * ease;
        c.y += (ty - c.y) * ease;
        c.z += (tz - c.z) * ease;
        const vw = c.w * hoverScale(c);
        c.vw = Math.abs(vw - c.vw) < 0.3 ? vw : c.vw + (vw - c.vw) * ease; // sizes change smoothly too
        if (c.shownW !== c.vw) { c.node.style.width = c.node.style.height = `${c.vw}px`; c.shownW = c.vw; }
        c.node.style.transform = `translate3d(${(c.x - c.vw / 2).toFixed(2)}px, ${(c.y - c.vw / 2).toFixed(2)}px, ${c.z.toFixed(2)}px)`;
    });

    space.raf = requestAnimationFrame(tick);
}

function startSpace() {
    if (space.raf) return;
    space.last = 0;
    space.raf = requestAnimationFrame(tick);
    space.stage.querySelectorAll('video').forEach((v) => v.play().catch(() => {}));
}

function stopSpace() {
    cancelAnimationFrame(space.raf);
    space.raf = 0;
    hoverCard(null);
    space.stage.querySelectorAll('video').forEach((v) => v.pause());
}

// ---------- PROJECT ----------
// The work's text on the left; its images beside it as small black & white
// squares in a loose grid that keeps file order. Hover: the square moves to the
// middle of the gallery, grows to its full proportions, turns to colour and
// (for a video) plays with sound; leaving sends it back, small and grey.

let current = { work: null, index: -1 };
const gallery = { items: [], size: 150, hovered: null, layouts: {} };

const pad = (n) => String(n).padStart(2, '0');

function renderProject(work) {
    current = { work, index: -1 };

    $('#project-title').textContent = work.title;
    $('#project-year').textContent = work.year;
    $('#project-cat').textContent = CATEGORIES[work.category];
    $('#project-desc').textContent = work.desc;
    $('#project-desc').hidden = !work.desc;
    $('#project-process').textContent = work.process || '';
    $('#project-process').hidden = !work.process;

    const credits = $('#project-credits');
    credits.innerHTML = '';
    const rows = { ...(work.role ? { Role: work.role } : {}), ...(work.credits || {}) };
    for (const [k, v] of Object.entries(rows)) {
        credits.appendChild(el('dt', { text: k }));
        credits.appendChild(el('dd', { text: v }));
    }

    const links = $('#project-links');
    links.innerHTML = '';
    for (const [label, href] of Object.entries(work.links || {})) {
        links.appendChild(el('a', { href, target: '_blank', rel: 'noopener' }, [document.createTextNode(label), arrow('out')]));
    }

    // prev / next stay inside the work's own category, and wrap round at its ends
    const same = WORKS.filter((w) => w.category === work.category);
    const idx = same.indexOf(work);
    const prev = same[(idx - 1 + same.length) % same.length];
    const next = same[(idx + 1) % same.length];
    $('#project-prev').href = `#work/${prev.slug}`;
    $('#project-prev').replaceChildren(arrow('left'), document.createTextNode('Prev project'));
    $('#project-prev').title = prev.title;
    $('#project-next').href = `#work/${next.slug}`;
    $('#project-next').replaceChildren(document.createTextNode('Next project'), arrow('right'));
    $('#project-next').title = next.title;

    fitProject();
    buildGallery(work);
}

// the title and every role / credit stay on one line: the letters get a little smaller until it fits
function fitCredits() {
    document.querySelectorAll('#project-title, #project-credits dd').forEach((dd) => {
        dd.style.fontSize = '';
        let size = parseFloat(getComputedStyle(dd).fontSize);
        while (dd.scrollWidth > dd.clientWidth && size > (dd.id ? 15 : 9.5)) { size -= 0.25; dd.style.fontSize = `${size}px`; }
    });
}

// a work's text never scrolls on a computer: when it's too tall for its column, first the
// space between the paragraphs shrinks, then the lines get closer, then the letters smaller
function fitText() {
    const box = document.querySelector('.project-scroll');
    ['gap', 'fontSize', 'lineHeight'].forEach((k) => { box.style[k] = ''; });
    if (innerWidth <= 760) return;
    const tooTall = () => box.scrollHeight > box.clientHeight + 1;
    for (let gap = 11; gap >= 6 && tooTall(); gap--) box.style.gap = `${gap}px`;
    for (let lh = 1.46; lh >= 1.34 && tooTall(); lh -= 0.04) box.style.lineHeight = lh;
    for (let size = 11.75; size >= 9.5 && tooTall(); size -= 0.25) box.style.fontSize = `${size}px`;
}
const fitProject = () => { if (current.work) { fitCredits(); fitText(); } };
document.fonts.ready.then(() => fitProject());
window.addEventListener('resize', fitProject);

function buildGallery(work) {
    const box = $('#gallery');
    box.replaceChildren();
    hideFocus();
    const total = work.media.length;

    gallery.items = work.media.map((m, i) => {
        const media = el('div', { class: 'g-media' });
        const node = el('div', { class: 'g-item', style: `animation-delay:${Math.min(i, 20) * 30}ms` }, [media]);
        const item = { node, i, m, row: 0, x: 0, y: 0, ratio: 1 }; // ratio = width ÷ height of the real media

        if (typeof m === 'string' && isVideoFile(m)) {
            // every video loops by itself, silent and grey: a short small clip of it
            // (the original plays, with sound, only when hovered)
            node.classList.add('is-video');
            const v = el('video', { src: src((work.clips || {})[m] || m), playsinline: '', loop: '', preload: 'auto' });
            v.muted = true;
            v.autoplay = true;
            v.addEventListener('loadedmetadata', () => { if (v.videoHeight) item.ratio = v.videoWidth / v.videoHeight; });
            media.appendChild(v);
        } else if (typeof m === 'string') {
            const img = el('img', { src: src(m), alt: '', loading: 'lazy', draggable: 'false' });
            img.addEventListener('load', () => { if (img.naturalHeight) item.ratio = img.naturalWidth / img.naturalHeight; });
            media.appendChild(img);
        } else {
            // a Vimeo video loops silently too, over its thumbnail, zoomed to fill the square
            node.classList.add('is-video');
            const player = vimeoCover([m.vimeo], { title: work.title });
            media.appendChild(player);
            vimeoInfo(m.vimeo).then(({ thumb, ratio }) => {
                item.ratio = 100 / ratio;
                if (thumb) player.prepend(el('img', { src: thumb, alt: '' }));
            });
        }

        // mouse: hover enlarges; touch: a tap enlarges, a tap on it again (or anywhere else) closes it
        const byTap = () => box.clientWidth < 600 || isTouch();
        node.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && box.clientWidth >= 600) showFocus(item); });
        node.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && box.clientWidth >= 600 && gallery.hovered === item) hideFocus(); });
        node.addEventListener('click', () => {
            if (!byTap()) return;
            if (gallery.hovered === item) hideFocus(); else showFocus(item);
        });
        box.appendChild(node);
        return item;
    });

    if (!total) box.appendChild(el('p', { class: 'stage-empty', text: 'Coming soon' }));
    // first placement lands straight in place
    box.classList.add('no-slide');
    layoutGallery();
    box.offsetWidth;
    box.classList.remove('no-slide');
}

// The gallery's square is the same size in every work: the size at which a work
// of G_REF images (90frame's 13, which looked right) just fills the gallery space.
// Each work gets a block with some empty places, centred in that space; one image
// is one square in the middle. A work with many more images is taller than the
// space, and the gallery scrolls. Hover makes any of them big.
const G_EMPTY = 0.66; // about a third of the places stay empty, room to move
const G_REF = 13;     // the square is sized so this many images fill the space

function gallerySize(W, H) {
    const want = Math.ceil(G_REF / G_EMPTY);
    let size = H;
    for (let rows = 1; rows <= 40; rows++) {
        size = (H - (rows - 1) * GAP) / rows;
        const cols = Math.floor((W + GAP) / (size + GAP));
        if (cols >= 1 && cols * rows >= want) break;
    }
    return Math.floor(size);
}

function layoutGallery() {
    const box = $('#gallery');
    const items = gallery.items;
    if (!items.length) return;

    const W = box.clientWidth;
    const n = items.length;
    // a phone: four columns across, and the gallery only as tall as its rows (set below)
    const phone = W < 600;
    if (phone) { box.style.height = ''; box.style.setProperty('--g-content', '0px'); }
    const H = box.clientHeight;
    const size = gallery.size = phone ? Math.floor((W - 3 * GAP) / 4) : gallerySize(W, H);
    const maxCols = Math.max(1, Math.floor((W + GAP) / (size + GAP)));
    const maxRows = Math.max(1, Math.floor((H + GAP) / (size + GAP)));

    // a block a little wider than tall, with room for the empty places
    // (big works leave fewer places empty, so they scroll less).
    // lead: yes in info.txt -> the first item sits alone in the top row, the rest below
    // groups: in info.txt -> each group has its own row(s), its items side by side
    const groups = (current.work.groups || []).length ? current.work.groups : null;
    const lead = !groups && current.work.lead && n > 1;
    const rest = lead ? n - 1 : n;
    const want = rest < 2 ? rest : Math.ceil(rest / (rest > G_REF * 1.5 ? 0.85 : G_EMPTY));
    const avail = phone ? 99 : Math.max(1, maxRows - (lead ? 1 : 0)); // rows that fit on screen, below a lead
    let cols = phone ? Math.min(4, Math.max(1, want)) : Math.min(maxCols, Math.max(1, Math.round(Math.sqrt(want * 1.6))));
    let rows = Math.ceil(want / cols);
    if (rows > avail) {
        cols = maxCols;
        // everything should be seen: use the whole visible block, leaving fewer places
        // empty; only if even a full block can't hold them all does it grow sideways and scroll
        rows = avail;
        if (rest > cols * avail) cols = Math.ceil(want / avail);
    }
    if (lead) rows += 1;
    if (groups) {
        // wide enough for the largest group plus one empty place to move into
        cols = Math.min(maxCols, phone ? 4 : Math.max(...groups) + 1);
        rows = groups.reduce((sum, g) => sum + Math.ceil(g / cols), 0);
    }
    gallery.rows = rows;
    gallery.cols = cols;

    // which places hold an image, in file order. Kept per work, so a resize or
    // a return visit keeps the same arrangement.
    const cells = rows * cols;
    const kept = gallery.layouts[current.work.slug];
    let order;
    if (kept && kept.rows === rows && kept.cols === cols) order = kept.order;
    else if (groups) {
        order = [];
        let row = 0;
        groups.forEach((g) => {
            const start = g < cols ? Math.floor(Math.random() * (cols - g + 1)) : 0; // a short row starts anywhere
            for (let i = 0; i < g; i++) order.push((row + Math.floor(i / cols)) * cols + (i % cols) + start);
            row += Math.ceil(g / cols);
        });
        gallery.layouts[current.work.slug] = { rows, cols, order };
    } else {
        const chosen = new Set();
        const first = lead ? cols : 0; // with a lead, the others start on the second row
        if (lead) chosen.add(Math.floor((Math.min(cols, maxCols) - 1) / 2)); // the lead: alone, in the middle of the top row
        if (rest >= 2 && rows - (lead ? 1 : 0) > 1) {
            chosen.add(first + Math.floor(Math.random() * cols));
            chosen.add((rows - 1) * cols + Math.floor(Math.random() * cols));
        }
        const pool = shuffle([...Array(cells).keys()].filter((c) => c >= first && !chosen.has(c)));
        while (chosen.size < Math.min(n, cells)) chosen.add(pool.pop());
        // reading order: along the rows; in a gallery that scrolls sideways, column by column
        const at = (c) => (!phone && cols > maxCols && !(lead && c < cols) ? cols + (c % cols) * rows + Math.floor(c / cols) : c);
        order = [...chosen].sort((a, b) => at(a) - at(b));
        gallery.layouts[current.work.slug] = { rows, cols, order };
    }

    // the block sits in the middle of the gallery space (taller ones start at the top and scroll)
    const blockH = rows * (size + GAP) - GAP;
    if (phone) box.style.height = `${blockH}px`;
    gallery.left = Math.max(0, (W - (cols * (size + GAP) - GAP)) / 2);
    gallery.top = phone ? 0 : Math.max(0, (H - blockH) / 2);
    const blockW = cols * (size + GAP) - GAP;
    box.style.setProperty('--g-content', phone ? '0px' : `${blockW}px`);
    box.classList.toggle('scrolls', !phone && blockW > W + 1);
    box.classList.remove('at-end');
    box.scrollLeft = 0;
    items.forEach((it, k) => {
        const cell = order[k] ?? 0;
        moveItem(it, Math.floor(cell / cols), cell % cols);
    });

    box.style.setProperty('--g-size', `${size}px`);
    placeItems();
}

function moveItem(it, row, col) {
    const size = gallery.size;
    Object.assign(it, { row, col, x: gallery.left + col * (size + GAP), y: gallery.top + row * (size + GAP) });
}

// The images take turns moving sideways into an empty place in their row: one
// moves, then the one behind it follows into the place it left, and so on, like
// a chase; then another row, another direction. Holds still while one is hovered.
function galleryStep() {
    if (!current.work || gallery.hovered || document.body.dataset.view !== 'project') return;
    const items = gallery.items;
    if (items.length < 2) return;
    const at = (r, c) => items.find((it) => it.row === r && it.col === c);
    const free = (r, c) => c >= 0 && c < gallery.cols && !at(r, c);

    // carry on the chase: the next one behind fills the place just left
    const g = gallery.chase;
    if (g && Math.random() < 0.85) {
        const next = at(g.row, g.col - g.dir);
        if (next && free(g.row, g.col)) {
            moveItem(next, g.row, g.col);
            gallery.chase = { row: g.row, col: g.col - g.dir, dir: g.dir };
            placeItems();
            return;
        }
    }
    // start a new chase: any image with an empty place beside it in its row
    const movable = [];
    items.forEach((it) => {
        if (free(it.row, it.col + 1)) movable.push([it, 1]);
        if (free(it.row, it.col - 1)) movable.push([it, -1]);
    });
    if (!movable.length) { gallery.chase = null; return; }
    const [it, dir] = movable[Math.floor(Math.random() * movable.length)];
    const from = it.col;
    moveItem(it, it.row, it.col + dir);
    gallery.chase = { row: it.row, col: from, dir };
    placeItems();
}
setInterval(galleryStep, 900);

// a gallery with many images scrolls sideways; an ordinary mouse wheel moves it too
$('#gallery').addEventListener('wheel', (e) => {
    const box = e.currentTarget;
    if (!box.classList.contains('scrolls') || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    box.scrollLeft += e.deltaY;
}, { passive: false });
$('#gallery').addEventListener('scroll', (e) => {
    const box = e.currentTarget;
    box.classList.toggle('at-end', box.scrollLeft + box.clientWidth > box.scrollWidth - 8);
});

function placeItems() {
    gallery.items.forEach((it) => {
        it.node.style.transform = `translate(${it.x}px, ${it.y}px)`;
    });
}

// ---------- HOVER FOCUS ----------
// A copy of the hovered media flies from its square to the middle of the
// gallery, growing to its real proportions and turning to colour. Each hover
// gets its own copy, so one can fly back while the next flies out.

// the biggest box with the media's proportions that fits the gallery, centred
// the caption is exactly as wide as the image, so the two are sized together: the image
// gives up height until both fit in the room there is. Only under a very narrow image is the
// caption wider than it (NOTE_MIN), from the same left edge, so it stays readable
const NOTE_MIN = 230;
function fitWithNote(w, h, ratio, room, focus) {
    const note = focus && focus.querySelector('.g-focus-note');
    let noteH = 0;
    for (let k = 0; k < 40; k++) {
        if (note) { note.style.width = `${Math.max(w, NOTE_MIN)}px`; noteH = note.offsetHeight + 10; }
        if (h + noteH <= room + 0.5 || h <= 140) break;
        h = Math.max(140, h - Math.max(4, (h + noteH - room) / 2));
        w = h * ratio;
    }
    return { w, h, noteH };
}

function focusRect(ratio, focus) {
    const box = $('#gallery');
    const W = box.clientWidth, H = box.clientHeight;
    // a phone's gallery is short, so the enlarged image may spill above and below it
    const phone = W < 600;
    const note = focus && focus.querySelector('.g-focus-note');
    const maxW = W * (phone ? 1 : 0.86), maxH = phone ? innerHeight : H * 0.86;
    let w = maxW, h = w / ratio;
    if (h > maxH) { h = maxH; w = h * ratio; }
    if (phone) {
        // a phone: centred on the middle of the screen, wherever the page is scrolled
        const r = box.getBoundingClientRect();
        // image + caption together, centred between the header and the footer
        const top = Math.max($('.site-header').getBoundingClientRect().bottom, $('#cat-tabs').getBoundingClientRect().bottom) + 8;
        const bottom = $('.site-footer').getBoundingClientRect().top - 12;
        const fit = fitWithNote(w, h, ratio, bottom - top, focus);
        ({ w, h } = fit);
        const room = bottom - top - fit.noteH;
        return { left: (W - Math.max(w, note ? NOTE_MIN : 0)) / 2, top: top + (room - h) / 2 - r.top, width: w, height: h };
    }
    // centred in the part of the gallery you can see (it may be scrolled)
    // with its caption under it
    const fit = fitWithNote(w, h, ratio, H, focus);
    ({ w, h } = fit);
    const noteH = fit.noteH;
    return { left: box.scrollLeft + (W - Math.max(w, note ? NOTE_MIN : 0)) / 2, top: (H - h - noteH) / 2, width: w, height: h };
}

function squareRect(item) {
    return { left: item.x, top: item.y, width: gallery.size, height: gallery.size };
}

function setRect(node, r) {
    node.style.left = `${r.left}px`;
    node.style.top = `${r.top}px`;
    node.style.width = `${r.width}px`;
    node.style.height = `${r.height}px`;
}

// where each enlarged video was left, so coming back carries on from there
const leftAt = new Map();
const mediaKey = (m) => (typeof m === 'string' ? m : `vimeo:${m.vimeo}`);

// Vimeo reports its time by messages, and is sent back to where it was left
window.addEventListener('message', (e) => {
    if (e.origin !== 'https://player.vimeo.com') return;
    const item = gallery.hovered;
    const frame = item && item.focus && item.focus.querySelector('iframe');
    if (!frame || frame.contentWindow !== e.source) return;
    let data;
    try { data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
    const send = (method, value) => frame.contentWindow.postMessage(JSON.stringify({ method, value }), e.origin);
    const key = mediaKey(item.m);
    if (data.event === 'ready') {
        frame.resume = leftAt.get(key) || 0;
        if (frame.resume) send('seekTo', frame.resume);
        send('addEventListener', 'playProgress');
    }
    if (data.event === 'playProgress' && data.data) {
        // the first reports may come before the jump has happened: ask again, don't record them
        if (frame.resume && data.data.seconds < frame.resume - 2 && (frame.asked = (frame.asked || 0) + 1) < 12) { send('seekTo', frame.resume); return; }
        frame.resume = 0;
        if (data.data.seconds > 0) leftAt.set(key, data.data.seconds);
    }
});

function showFocus(item) {
    if (gallery.hovered === item) return;
    hideFocus();
    gallery.hovered = item;
    const { m, i } = item;
    const work = current.work;

    let media;
    if (typeof m === 'string' && isVideoFile(m)) {
        const grid = item.node.querySelector('video');
        media = el('video', { src: src(m), playsinline: '', loop: '' });
        // carry on from where it was left; the first time, from where the loop is
        const from = leftAt.has(m) ? leftAt.get(m) : (grid ? grid.currentTime : 0);
        media.addEventListener('loadedmetadata', () => { if (from < media.duration - 0.3) media.currentTime = from; }, { once: true });
        const silent = (work.mute || []).includes(m); // mute: in info.txt
        media.muted = silent;
        // browsers allow sound only after a click on the page: until then play
        // silently and say so; the first click turns the sound on (see below)
        media.play().catch(() => {
            media.muted = true;
            media.play().catch(() => {});
            if (!silent) soundBlocked(true);
        });
    } else if (typeof m === 'string') {
        media = el('img', { src: src(m), alt: work.title });
    } else {
        media = el('iframe', {
            src: `https://player.vimeo.com/video/${m.vimeo}?autoplay=1&muted=${(work.mute || []).includes(m.vimeo) ? 1 : 0}&loop=1&controls=0&title=0&byline=0&portrait=0&dnt=1`,
            allow: 'autoplay; fullscreen', title: `${work.title} video`
        });
    }

    const caption = (work.captions || {})[i + 1];

    // boxed: in info.txt -> shown whole, inside a black square
    const boxed = (work.boxed || []).includes(m);
    const focus = el('div', { class: boxed ? 'g-focus is-boxed' : 'g-focus' }, [el('div', { class: 'g-focus-media' }, [media])]);
    // the number + caption sit right under the enlarged image, so they're seen with it.
    // An invisible copy of the whole caption gives it its height before the text types in.
    const num = `${pad(i + 1)} / ${pad(work.media.length)}`;
    const live = el('span', { class: 'media-note-text' });
    focus.appendChild(el('div', { class: 'g-focus-note' }, [
        el('div', { class: 'cb-ghost', 'aria-hidden': 'true' }, [el('span', { class: 'media-note-num', text: num }), el('span', { class: 'media-note-text', text: caption || '' })]),
        el('div', { class: 'cb-live' }, [el('span', { class: 'media-note-num', text: num }), live]),
        el('span', { class: 'media-note-sound', hidden: '', text: 'Click for sound' })
    ]));
    setTimeout(() => typeText(live, caption || ''), 350);
    if (isTouch() || innerWidth < 600) focus.classList.add('is-touch'); // a tap on the enlarged image itself closes it
    setRect(focus, squareRect(item));
    $('#gallery').appendChild(focus);
    item.node.classList.add('is-away');
    focus.offsetWidth; // start from the square, then fly
    focus.classList.add('is-open');
    setRect(focus, focusRect(boxed ? 1 : item.ratio, focus));
    item.focus = focus;
}

// the caption types itself in, a few letters at a time, so the change is noticed
let typing = 0;
function typeText(node, text) {
    clearInterval(typing);
    node.textContent = '';
    if (!text) return;
    let n = 0;
    typing = setInterval(() => {
        n = Math.min(text.length, n + 2);
        node.textContent = text.slice(0, n);
        if (n >= text.length) clearInterval(typing);
    }, 18);
}

// touch: a tap anywhere that isn't a gallery square (the enlarged image included) closes it
document.addEventListener('click', (e) => {
    if (!(isTouch() || innerWidth < 600) || !gallery.hovered) return;
    if (e.target.closest('.g-item')) return;
    hideFocus();
});

// ---------- SOUND ----------
// Sound can't start before the visitor has clicked (or pressed a key) on the
// page. If a hovered video had to start silent, a hint shows in the text column,
// and the first click anywhere turns its sound on.
function soundBlocked(on) {
    const hint = document.querySelector('.g-focus.is-open .media-note-sound');
    if (hint) hint.hidden = !on;
}

function unlockSound() {
    soundBlocked(false);
    const focus = gallery.hovered && gallery.hovered.focus;
    if (!focus) return;
    const m = gallery.hovered.m;
    if ((current.work.mute || []).includes(typeof m === 'string' ? m : m.vimeo)) return; // silenced in info.txt
    const v = focus.querySelector('video');
    if (v && v.muted) { v.muted = false; v.play().catch(() => {}); }
    const f = focus.querySelector('iframe');
    if (f) {
        f.contentWindow.postMessage(JSON.stringify({ method: 'setMuted', value: false }), '*');
        f.contentWindow.postMessage(JSON.stringify({ method: 'setVolume', value: 1 }), '*');
    }
}
document.addEventListener('pointerdown', unlockSound);
document.addEventListener('keydown', unlockSound);

function hideFocus() {
    const item = gallery.hovered;
    gallery.hovered = null;
    soundBlocked(false);
    if (!item || !item.focus) return;
    const focus = item.focus;
    item.focus = null;
    const media = focus.querySelector('video');
    if (media) {
        // pause on this very frame and remember it
        media.pause();
        media.muted = true;
        if (media.readyState >= 1) leftAt.set(mediaKey(item.m), media.currentTime);
    }
    const frame = focus.querySelector('iframe');
    if (frame && frame.contentWindow) frame.contentWindow.postMessage(JSON.stringify({ method: 'pause' }), 'https://player.vimeo.com');
    focus.classList.remove('is-open');
    setRect(focus, squareRect(item));
    const done = () => {
        focus.remove();
        if (!item.focus) item.node.classList.remove('is-away');
    };
    focus.addEventListener('transitionend', (e) => { if (e.propertyName === 'width') done(); }, { once: false });
    setTimeout(() => { if (focus.isConnected) done(); }, 900);
}

window.addEventListener('resize', () => {
    if (current.work) {
        const box = $('#gallery');
        box.classList.add('no-slide');
        hideFocus();
        layoutGallery();
        box.offsetWidth;
        box.classList.remove('no-slide');
    }
});

// ---------- ROUTER ----------
const VIEWS = ['home', 'project', 'cv'];

// on a work's page, its category is marked in the tabs
function markCurrentTab() {
    const cat = document.body.dataset.view === 'project' && current.work ? current.work.category : null;
    document.querySelectorAll('#cat-tabs button').forEach((b) => b.classList.toggle('is-current', b.dataset.category === cat));
}

function showView(name) {
    VIEWS.forEach((v) => { $(`#view-${v}`).hidden = v !== name; });
    // a work's page belongs under Work: it stays underlined there too
    const section = name === 'project' ? 'home' : name;
    document.querySelectorAll('.site-nav a').forEach((a) =>
        a.classList.toggle('is-active', a.dataset.view === section));
    document.body.dataset.view = name;
    window.scrollTo(0, 0);
    markCurrentTab();
}

function route() {
    const hash = decodeURIComponent(location.hash.replace(/^#/, ''));
    const match = hash.match(/^work\/(.+)$/);
    const work = match && WORKS.find((w) => w.slug === match[1]);

    if (work) {
        stopSpace();
        hideFocus();
        showView('project');
        renderProject(work);
        markCurrentTab();
        document.title = `${work.title} — Shaked Kletter`;
        return;
    }

    hideFocus();
    $('#gallery').replaceChildren(); // stops any playing video
    current = { work: null, index: -1 };

    if (hash === 'cv') { stopSpace(); showView('cv'); document.title = 'CV — Shaked Kletter'; return; }

    showView('home');
    if (space.pending) { selectCategory(space.pending); space.pending = null; }
    startSpace();
    document.title = 'Shaked Kletter — Portfolio';
}

// keyboard: on a work's page Esc goes back to all work
document.addEventListener('keydown', (e) => {
    if (current.work && e.key === 'Escape') location.hash = '';
});

// ---------- CURSOR ----------
// a small square cursor that follows the mouse; 'difference' (style.css) keeps it
// visible on both white and dark
(() => {
    const cursor = el('div', { class: 'cursor', 'aria-hidden': 'true' });
    document.body.appendChild(cursor);
    document.body.classList.add('has-cursor');
    cursor.classList.add('is-out');
    document.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        cursor.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
        cursor.classList.remove('is-out');
    });
    document.documentElement.addEventListener('mouseleave', () => cursor.classList.add('is-out'));
})();

// ---------- CV PORTRAIT STRIP ----------
// Copies of the portrait drift along the strip (upward on a computer, right to
// left on a phone), each at its own ever-changing speed. A faster one catches up
// with the photo ahead, touches it and pushes it along, so the white gaps keep
// changing: wide, narrow, touching. A photo leaving one end comes back in at the
// other after a random gap. Hover (or a finger on it) speeds them all up.
(() => {
    const box = document.querySelector('.cv-photo');
    const imgs = box ? [...box.querySelectorAll('.cv-strip img')] : [];
    if (!imgs.length) return;

    const SPEED = 34;          // px per second, on average
    const FAST = 4;            // hover: this many times faster
    let fast = false, boost = 1, last = 0;
    box.addEventListener('mouseenter', () => { fast = true; });
    box.addEventListener('mouseleave', () => { fast = false; });
    // touch: fast while the finger is down, and a quick tap still gives a short burst
    let burst = 0;
    box.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { fast = true; clearTimeout(burst); } });
    const release = (e) => { if (e.pointerType !== 'mouse') burst = setTimeout(() => { fast = false; }, 1200); };
    box.addEventListener('pointerup', release);
    box.addEventListener('pointercancel', release);

    // the strip runs sideways when it is wider than tall (a phone), else upward
    const sideways = () => box.clientWidth > box.clientHeight;
    const frame = () => (sideways() ? box.clientHeight : box.clientWidth);   // one photo's size
    const length = () => (sideways() ? box.clientWidth : box.clientHeight);  // the strip's length
    const gapRand = () => frame() * (Math.random() < 0.3 ? rand(0, 0.08) : rand(0.15, 0.9));

    // start: stacked from the top with random gaps
    let y = 0;
    const photos = imgs.map((img) => {
        const p = { img, y, f: rand(0.25, 0.7), ph: rand(0, 6.3), f2: rand(0.6, 1.3), ph2: rand(0, 6.3) };
        y += frame() + gapRand();
        return p;
    });

    function step(now) {
        requestAnimationFrame(step);
        const dt = Math.min(0.05, (now - (last || now)) / 1000);
        last = now;
        if (document.body.dataset.view !== 'cv') return;
        const F = frame(), H = length(), t = now / 1000;
        // speed up and slow down smoothly rather than jumping
        boost += ((fast ? FAST : 1) - boost) * (1 - Math.exp(-dt * 4));

        photos.sort((a, b) => a.y - b.y); // top first
        photos.forEach((p, i) => {
            // speed swings between nearly still and quick
            let v = SPEED * (0.15 + 1.7 * (0.5 + 0.35 * Math.sin(t * p.f + p.ph) + 0.15 * Math.sin(t * p.f2 + p.ph2)));
            // a photo that has fallen far behind the one above hurries to close the gap
            const above = photos[i - 1];
            if (above && p.y - (above.y + F) > F * 1.1) v *= 2.2;
            p.y -= v * boost * dt;
        });
        // pushing: a photo can't pass the one above it; it touches and shoves it up
        for (let i = photos.length - 1; i > 0; i--) {
            const limit = photos[i].y - F;
            if (photos[i - 1].y > limit) photos[i - 1].y = limit;
        }
        // gone off the top: back in below the lowest one, after a random gap
        const top = photos[0];
        if (top.y + F < 0) {
            const lowest = photos[photos.length - 1];
            top.y = Math.max(H, lowest.y + F + gapRand());
        }
        // y is the distance along the strip: down the column, or along the row from the left
        const side = sideways();
        photos.forEach((p) => {
            p.img.style.width = p.img.style.height = `${F}px`;
            p.img.style.transform = side ? `translateX(${p.y.toFixed(2)}px)` : `translateY(${p.y.toFixed(2)}px)`;
        });
    }
    requestAnimationFrame(step);
})();

// ---------- INIT ----------
buildSpace();
// on a computer a page pushes the last one out, each time in another direction
// (browsers without view transitions simply switch). Next project always comes in from
// the right and Prev from the left, like their arrows; everything else may go any way.
let lastPush = '', nextPush = '';
$('#project-next').addEventListener('click', () => { nextPush = 'left'; });   // the pages move left, the new one enters from the right
$('#project-prev').addEventListener('click', () => { nextPush = 'right'; });

// a phone: swiping left on the open work or its text opens it
let swipe = null;
const onPick = (e) => space.phone && space.hovered && (e.target.closest('#phone-info') || e.target.closest('.card.is-hovered'));
document.addEventListener('touchstart', (e) => { swipe = onPick(e) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
document.addEventListener('touchend', (e) => {
    if (!swipe || !space.hovered) return;
    const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
    if (dx < -45 && Math.abs(dy) < Math.abs(dx)) location.hash = `work/${space.hovered.work.slug}`;
    swipe = null;
}, { passive: true });
function go() {
    if (!document.startViewTransition) { route(); return; }
    let ways = ['left', 'right', 'up', 'down'].filter((d) => d !== lastPush);
    if (innerWidth <= 760) {
        // a phone, always sideways: into a work from the right, back out from the left
        const toWork = /^#work\//.test(location.hash), fromWork = document.body.dataset.view === 'project';
        ways = toWork ? ['left'] : fromWork ? ['right'] : ['left', 'right'];
    }
    lastPush = document.documentElement.dataset.push = nextPush || ways[Math.floor(Math.random() * ways.length)];
    nextPush = '';
    const t = document.startViewTransition(route);
    t.ready.catch(() => {}); // a newer click simply takes over
    t.finished.catch(() => {});
}
window.addEventListener('hashchange', go);
route();
