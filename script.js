// =========================================================
// SHAKED KLETTER — PORTFOLIO v5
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


// ---------- HELPERS ----------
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

// ---------- HOME GRID ----------
function buildGrid() {
    const grid = $('#works-grid');

    WORKS.forEach((work, i) => {
        const thumb = work.thumb
            ? el('img', { src: src(work.thumb), alt: work.title, loading: 'lazy' })
            : el('div', { class: 'thumb-placeholder', text: work.title });

        const item = el('li', {
            class: 'work',
            'data-category': work.category,
            style: `animation-delay:${i * 40}ms`
        }, [
            el('a', { href: `#work/${work.slug}` }, [
                // top group aligns with the image's top edge, bottom group with its bottom edge
                el('div', { class: 'work-text' }, [
                    el('div', { class: 'work-text-top' }, [
                        el('span', { class: 'work-title', text: work.title }),
                        el('span', { class: 'work-year', text: work.year })
                    ]),
                    el('div', { class: 'work-text-bottom' }, [
                        el('span', { class: 'work-cat', text: CATEGORIES[work.category] }),
                        el('span', { class: 'work-role', text: work.role })
                    ])
                ]),
                el('div', { class: 'work-thumb' }, [thumb])
            ])
        ]);

        // tell the page which category is hovered (lights up the intro line)
        item.addEventListener('mouseenter', () => { document.body.dataset.hover = work.category; });
        item.addEventListener('mouseleave', () => { delete document.body.dataset.hover; });

        grid.appendChild(item);
    });

    fitCaptions();
}

// every card gets the width of the widest caption, so all images sit in straight columns
function fitCaptions() {
    const root = document.documentElement;
    // each line shrinks to its text (align-items: flex-end), so its width is the line's real length
    const widest = Math.max(...[...document.querySelectorAll('.work-text span')].map((t) => t.getBoundingClientRect().width));
    root.style.setProperty('--caption', `${Math.ceil(widest)}px`);
}

document.fonts.ready.then(fitCaptions);

// ---------- PROJECT ----------
let current = { work: null, index: -1 };

function renderProject(work) {
    current = { work, index: -1 };

    $('#project-title').textContent = work.title;
    $('#project-year').textContent = work.year;
    $('#project-cat').textContent = CATEGORIES[work.category];
    $('#project-desc').textContent = work.desc;
    $('#project-process').textContent = work.process || '';
    $('#project-process').hidden = !work.process;

    const credits = $('#project-credits');
    credits.innerHTML = '';
    const rows = { Role: work.role, ...(work.credits || {}) };
    for (const [k, v] of Object.entries(rows)) {
        credits.appendChild(el('dt', { text: k }));
        credits.appendChild(el('dd', { text: v }));
    }

    const links = $('#project-links');
    links.innerHTML = '';
    for (const [label, href] of Object.entries(work.links || {})) {
        links.appendChild(el('a', { href, target: '_blank', rel: 'noopener', text: `${label} ↗` }));
    }

    const idx = WORKS.indexOf(work);
    const prev = WORKS[(idx - 1 + WORKS.length) % WORKS.length];
    const next = WORKS[(idx + 1) % WORKS.length];
    $('#project-prev').href = `#work/${prev.slug}`;
    $('#project-prev').textContent = `← ${prev.title}`;
    $('#project-next').href = `#work/${next.slug}`;
    $('#project-next').textContent = `${next.title} →`;

    // thumbnails
    const thumbs = $('#thumbs');
    thumbs.innerHTML = '';
    let hoverTimer;

    work.media.forEach((m, i) => {
        const li = el('li', { class: 'thumb', 'data-index': i, title: `${i + 1} / ${work.media.length}` });

        if (typeof m === 'string' && isVideoFile(m)) {
            li.classList.add('is-video');
            li.appendChild(el('video', { src: src(m), muted: '', preload: 'metadata', playsinline: '' }));
        } else if (typeof m === 'string') {
            li.appendChild(el('img', { src: src(m), alt: '', loading: 'lazy' }));
        } else {
            li.classList.add('is-video');
            const label = el('span', { class: 'thumb-label', text: 'Video' });
            li.appendChild(label);
            vimeoInfo(m.vimeo).then(({ thumb }) => {
                if (thumb) label.replaceWith(el('img', { src: thumb, alt: '' }));
            });
        }

        // hover swaps the large media (with a short delay so passing over doesn't flicker)
        li.addEventListener('mouseenter', () => {
            clearTimeout(hoverTimer);
            hoverTimer = setTimeout(() => showMedia(i), 90);
        });
        li.addEventListener('mouseleave', () => clearTimeout(hoverTimer));
        li.addEventListener('click', () => { clearTimeout(hoverTimer); showMedia(i); });

        thumbs.appendChild(li);
    });

    thumbs.hidden = work.media.length < 2;

    if (work.media.length) showMedia(0);
    else $('#stage').replaceChildren(el('p', { class: 'stage-empty', text: 'Coming soon' }));
}

function showMedia(i) {
    const { work } = current;
    if (!work || i === current.index || i < 0 || i >= work.media.length) return;
    current.index = i;

    const m = work.media[i];
    const stage = $('#stage');

    if (typeof m === 'string' && isVideoFile(m)) {
        const video = el('video', { src: src(m), loop: '', playsinline: '', controls: '', class: 'stage-file-video' });
        video.muted = true; // must be set as a property for autoplay to be allowed
        video.autoplay = true;
        stage.replaceChildren(video);
    } else if (typeof m === 'string') {
        stage.replaceChildren(el('img', { src: src(m), alt: work.title }));
    } else {
        const params = 'autoplay=1&muted=1&loop=1&title=0&byline=0&portrait=0&badge=0&dnt=1';
        const box = el('div', { class: 'stage-video', 'data-ratio': m.ratio || 56.25 }, [
            el('iframe', {
                src: `https://player.vimeo.com/video/${m.vimeo}?${params}`,
                allow: 'autoplay; fullscreen; picture-in-picture',
                allowfullscreen: '',
                title: `${work.title} video`
            })
        ]);
        stage.replaceChildren(box);
        fitVideo();
        // correct the proportions once Vimeo tells us the real size
        vimeoInfo(m.vimeo).then(({ ratio }) => {
            if (!box.isConnected) return;
            box.dataset.ratio = ratio;
            fitVideo();
        });
    }

    document.querySelectorAll('.thumb').forEach((t) =>
        t.classList.toggle('is-active', Number(t.dataset.index) === i));
}

// size a video to the largest box with its ratio that fits the stage
function fitVideo() {
    const box = document.querySelector('.stage-video');
    if (!box) return;
    const ratio = Number(box.dataset.ratio) / 100;
    const s = $('#stage').getBoundingClientRect();
    let w = s.width;
    let h = w * ratio;
    if (h > s.height) { h = s.height; w = h / ratio; }
    box.style.width = `${w}px`;
    box.style.height = `${h}px`;
}

window.addEventListener('resize', fitVideo);

// ---------- ROUTER ----------
const VIEWS = ['home', 'project', 'cv'];

function showView(name) {
    VIEWS.forEach((v) => { $(`#view-${v}`).hidden = v !== name; });
    document.querySelectorAll('.site-nav a').forEach((a) =>
        a.classList.toggle('is-active', a.dataset.view === name));
    document.body.dataset.view = name;
    window.scrollTo(0, 0);
}

function route() {
    const hash = decodeURIComponent(location.hash.replace(/^#/, ''));
    const match = hash.match(/^work\/(.+)$/);
    const work = match && WORKS.find((w) => w.slug === match[1]);
    delete document.body.dataset.hover;

    if (work) {
        showView('project');
        renderProject(work);
        document.title = `${work.title} — Shaked Kletter`;
        return;
    }

    $('#stage').replaceChildren(); // stops any playing video
    current = { work: null, index: -1 };

    if (hash === 'cv') { showView('cv'); document.title = 'CV — Shaked Kletter'; return; }

    showView('home');
    document.title = 'Shaked Kletter — Portfolio';
}

// keyboard: ← → through the media, Esc back to all work
document.addEventListener('keydown', (e) => {
    if (!current.work) return;
    if (e.key === 'ArrowRight') showMedia(Math.min(current.index + 1, current.work.media.length - 1));
    if (e.key === 'ArrowLeft') showMedia(Math.max(current.index - 1, 0));
    if (e.key === 'Escape') location.hash = '';
});

// ---------- INIT ----------
buildGrid();
window.addEventListener('hashchange', route);
route();
