// Spotify inside the launcher instead of the TV's Spotify app: what's playing over its
// cover's colours, your playlists and Liked Songs, and lyrics to sing along to that light
// up line by line. Spotify keeps its own lyrics to itself, so they come from LRCLIB.
App.screens.spotify = (() => {
  const SANS = '"Helvetica Neue", SamsungOne, Roboto, "Segoe UI", Arial, sans-serif';
  const BG = '#121212', GREEN = '#1ed760', GREY = 'hsl(0,0%,33%)';
  const DARK = 'rgba(0,0,0,0.55)', DIM = 'rgba(255,255,255,0.6)';
  const LRCLIB = 'https://lrclib.net/api';
  const ART = 480, PAD = 48;                     // now playing cover, and room for its shadow
  const SHELF_Y = 730, COVER = 210, GAP = 40, SHOWN = 7;
  const LIST_Y = 420, THUMB = 60, ROW = 84, ROWS = 7;
  const LYRIC_X = 120, LYRIC_Y = 380, LYRIC_W = 1600, LINE = 78, BLOCK = 30;
  const LEAD = 0.25; // lines light up this early, to be read before they're sung
  const CONTROLS = ['shuffle', 'prev', 'toggle', 'next', 'repeat', 'lyrics', 'speaker'];

  // view: 'player', 'list' (a playlist's songs) or 'lyrics'. On the player, focus is on
  // 'controls' or the playlist 'shelf'; in a list, row -1 is PLAY and SHUFFLE.
  let view = 'player', focus = 'controls', btn = 2, shelf = 0, shelfPos = 0;
  let playlists = [], loadedAt = 0, note = '';
  let list = null, row = -1, listBtn = 0, listPos = 0;
  // shown: the track the art, colours and lyrics are for. offset: the viewer's nudge to
  // the lyrics' timing, in seconds.
  let shown, art = null, tone = GREY, back = null, oldBack = null, oldTone = GREY, fade = 1;
  let lyrics = null, scrolled = null, lyricsY = 0, offset = 0;
  let toast = '', toastAt = -10;
  const covers = new Map(), lyricCache = new Map(), fits = new Map();

  let logo = null;
  const logoImg = new Image();
  logoImg.onload = () => {
    // The circle fills the image's width; the extra height is transparent margin.
    const top = (logoImg.naturalHeight - logoImg.naturalWidth) / 2;
    const big = makeCanvas(192, 192, b => {
      b.imageSmoothingQuality = 'high';
      b.drawImage(logoImg, 0, top, logoImg.naturalWidth, logoImg.naturalWidth, 0, 0, 192, 192);
    });
    logo = makeCanvas(48, 48, b => {
      b.imageSmoothingQuality = 'high';
      b.drawImage(big, 0, 0, 48, 48);
    });
  };
  logoImg.src = 'img/logos/spotify.png';

  function font(weight, px) {
    return weight + ' ' + px + 'px ' + SANS;
  }

  // Cut to `max` pixels with an ellipsis, measured once per string.
  function fit(g, str, max) {
    const key = g.font + max + str;
    let out = fits.get(key);
    if (out === undefined) {
      out = str;
      if (g.measureText(out).width > max) {
        while (out.length > 1 && g.measureText(out + '…').width > max) out = out.slice(0, -1);
        out = out.trim() + '…';
      }
      if (fits.size > 600) fits.clear();
      fits.set(key, out);
    }
    return out;
  }

  function text(g, str, x, y, weight, px, color, max) {
    g.font = font(weight, px);
    g.fillStyle = color;
    g.fillText(max ? fit(g, str, max) : str, x, y);
  }

  function time(ms) {
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2);
  }

  function say(msg) {
    toast = msg;
    toastAt = clock;
  }

  // Player icons drawn on a 24-unit grid around (cx, cy), `size` pixels across.
  function icon(g, kind, cx, cy, size, color) {
    g.save();
    g.translate(cx, cy);
    g.scale(size / 24, size / 24);
    g.fillStyle = g.strokeStyle = color;
    g.lineWidth = 2;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    if (kind === 'play') {
      g.moveTo(-6, -9);
      g.lineTo(9, 0);
      g.lineTo(-6, 9);
      g.fill();
    } else if (kind === 'pause') {
      g.rect(-7, -9, 5, 18);
      g.rect(2, -9, 5, 18);
      g.fill();
    } else if (kind === 'next' || kind === 'prev') {
      if (kind === 'prev') g.scale(-1, 1);
      g.moveTo(-8, -8);
      g.lineTo(4, 0);
      g.lineTo(-8, 8);
      g.rect(5, -8, 3, 16);
      g.fill();
    } else if (kind === 'shuffle') {
      g.moveTo(-10, -6);
      g.bezierCurveTo(-1, -6, 1, 6, 9, 6);
      g.moveTo(-10, 6);
      g.bezierCurveTo(-1, 6, 1, -6, 9, -6);
      g.moveTo(6, -9);
      g.lineTo(9, -6);
      g.lineTo(6, -3);
      g.moveTo(6, 3);
      g.lineTo(9, 6);
      g.lineTo(6, 9);
      g.stroke();
    } else if (kind === 'repeat') {
      g.moveTo(4, -9);
      g.lineTo(7, -6);
      g.lineTo(4, -3);
      g.stroke();
      ICONS.rounded(g, -9, -6, 17, 12, 4);
      g.stroke();
    } else if (kind === 'lyrics') {
      ICONS.rounded(g, -4, -11, 8, 14, 4);
      g.fill();
      g.beginPath();
      g.arc(0, -2, 7.5, 0.15 * Math.PI, 0.85 * Math.PI);
      g.moveTo(0, 5.5);
      g.lineTo(0, 10);
      g.moveTo(-4, 10);
      g.lineTo(4, 10);
      g.stroke();
    } else if (kind === 'speaker') {
      g.rect(-10, -4, 4, 8);
      g.moveTo(-6, -4);
      g.lineTo(0, -9);
      g.lineTo(0, 9);
      g.lineTo(-6, 4);
      g.fill();
      g.beginPath();
      g.arc(1, 0, 5, -0.9, 0.9);
      g.stroke();
      g.beginPath();
      g.arc(1, 0, 9.5, -0.9, 0.9);
      g.stroke();
    } else if (kind === 'heart') {
      g.moveTo(0, 9);
      g.bezierCurveTo(-14, 0, -8, -12, 0, -4);
      g.bezierCurveTo(8, -12, 14, 0, 0, 9);
      g.fill();
    } else {
      g.arc(-4, 6, 4, 0, Math.PI * 2);
      g.rect(-1, -10, 2.5, 16);
      g.fill();
      g.beginPath();
      g.moveTo(1.5, -10);
      g.quadraticCurveTo(9, -8, 8, -1);
      g.quadraticCurveTo(6, -5, 1.5, -5);
      g.fill();
    }
    g.restore();
  }

  // ---- covers and colours ---------------------------------------------------

  // Spotify lists a cover's sizes largest first: the smallest still sharp at `size`.
  function pick(imgs, size) {
    imgs = imgs || [];
    const ok = imgs.filter(i => !i.width || i.width >= size);
    return (ok[ok.length - 1] || imgs[0] || {}).url;
  }

  // Covers drawn once at the size they're shown, so frames only copy them.
  function cover(url, size) {
    if (!url) return null;
    const key = size + url;
    if (!covers.has(key)) {
      covers.set(key, null);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => covers.set(key, makeCanvas(size, size, b => {
        ICONS.rounded(b, 0, 0, size, size, size > 100 ? 8 : 4);
        b.clip();
        b.imageSmoothingQuality = 'high';
        b.drawImage(img, 0, 0, size, size);
      }));
      img.src = url;
    }
    return covers.get(key);
  }

  function likedCover(size) {
    const key = 'liked' + size;
    if (!covers.has(key)) {
      covers.set(key, makeCanvas(size, size, b => {
        const grad = b.createLinearGradient(0, 0, size, size);
        grad.addColorStop(0, '#450af5');
        grad.addColorStop(1, '#c4efd9');
        ICONS.rounded(b, 0, 0, size, size, 8);
        b.fillStyle = grad;
        b.fill();
        icon(b, 'heart', size / 2, size / 2, size * 0.38, '#ffffff');
      }));
    }
    return covers.get(key);
  }

  function blank(g, x, y, size) {
    ICONS.rounded(g, x, y, size, size, size > 100 ? 8 : 4);
    g.fillStyle = '#282828';
    g.fill();
    icon(g, 'note', x + size / 2, y + size / 2, size * 0.4, '#7f7f7f');
  }

  // The cover's most colourful shade, kept dark enough for white text, as Spotify does.
  function colourOf(img) {
    try {
      const d = makeCanvas(10, 10, b => b.drawImage(img, 0, 0, 10, 10)).getContext('2d').getImageData(0, 0, 10, 10).data;
      let r = 0, gr = 0, bl = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const w = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) + 10;
        r += d[i] * w;
        gr += d[i + 1] * w;
        bl += d[i + 2] * w;
        n += w;
      }
      return toneOf(r / n / 255, gr / n / 255, bl / n / 255);
    } catch (e) {
      return GREY; // a cover the browser won't let us read
    }
  }

  function toneOf(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    }
    // Greys stay grey; colours get enough body to show behind the lyrics.
    if (s > 0.1) s = Math.max(s, 0.45);
    return 'hsl(' + Math.round(h * 60 + 360) % 360 + ',' + Math.round(Math.min(s, 0.8) * 100) + '%,' +
      Math.round(Math.min(0.42, Math.max(0.3, l)) * 100) + '%)';
  }

  function backdrop(c) {
    return makeCanvas(W, H, b => {
      b.fillStyle = BG;
      b.fillRect(0, 0, W, H);
      const grad = b.createLinearGradient(0, 0, 0, H * 0.85);
      grad.addColorStop(0, c);
      grad.addColorStop(1, BG);
      b.fillStyle = grad;
      b.fillRect(0, 0, W, H * 0.85);
    });
  }

  function setArt(canvas, c) {
    art = canvas;
    if (c === tone && back) return;
    oldTone = tone;
    oldBack = back;
    tone = c;
    back = backdrop(c);
    fade = 0;
  }

  // A new song: its cover, colours and lyrics. The old cover stays until the new one loads.
  function follow(now) {
    const track = now.track;
    shown = track ? track.id : null;
    offset = 0;
    lyrics = track ? findLyrics(track, Math.round(now.duration / 1000)) : null;
    if (!track || !track.image) return setArt(null, GREY);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (shown !== track.id) return;
      setArt(makeCanvas(ART + PAD * 2, ART + PAD * 2, b => {
        b.shadowColor = 'rgba(0,0,0,0.5)';
        b.shadowBlur = 40;
        b.shadowOffsetY = 12;
        ICONS.rounded(b, PAD, PAD, ART, ART, 10);
        b.fillStyle = '#000';
        b.fill();
        b.shadowColor = 'transparent';
        b.clip();
        b.imageSmoothingQuality = 'high';
        b.drawImage(img, PAD, PAD, ART, ART);
      }), colourOf(img));
    };
    img.onerror = () => {
      if (shown === track.id) setArt(null, GREY);
    };
    img.src = track.image;
  }

  // ---- lyrics ---------------------------------------------------------------

  function getJSON(url) {
    return fetch(url).then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)));
  }

  // "Song - Remastered 2011" and "Song (feat. X)" are just "Song" to LRCLIB's search.
  function bare(name) {
    return name.replace(/\s+-\s+.*$/, '').replace(/\s*[([](feat|ft|with)\b[^)\]]*[)\]]/ig, '').trim();
  }

  // The exact match first; failing that, a search for one about as long that's synced.
  function findLyrics(track, sec) {
    if (lyricCache.has(track.id)) return lyricCache.get(track.id);
    const id = track.id, q = s => encodeURIComponent(s);
    getJSON(LRCLIB + '/get?track_name=' + q(track.name) + '&artist_name=' + q(track.artist) + '&album_name=' + q(track.album) + '&duration=' + sec)
      .catch(() => null)
      .then(d => d && (d.syncedLyrics || d.instrumental) ? d :
        getJSON(LRCLIB + '/search?track_name=' + q(bare(track.name)) + '&artist_name=' + q(track.artist))
          .catch(() => [])
          .then(found => {
            const near = found.filter(f => Math.abs(f.duration - sec) < 8);
            return near.find(f => f.syncedLyrics) || d || near.find(f => f.plainLyrics);
          }))
      .then(d => {
        const l = parse(d);
        if (lyricCache.size > 40) lyricCache.clear();
        lyricCache.set(id, l);
        if (shown === id) lyrics = l;
      });
    return 'loading';
  }

  const STAMP = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
  function parse(d) {
    if (!d) return 'none';
    if (d.instrumental) return 'instrumental';
    const lines = [];
    (d.syncedLyrics || '').split('\n').forEach(row => {
      const words = row.replace(STAMP, '').trim();
      row.replace(STAMP, (m, min, sec) => lines.push({ t: min * 60 + +sec, text: words }));
    });
    if (lines.length) {
      lines.sort((a, b) => a.t - b.t);
      // A long intro gets the countdown dots too.
      if (lines[0].t > 4) lines.unshift({ t: 0, text: '' });
      return { synced: true, lines };
    }
    if (d.plainLyrics) return { synced: false, lines: d.plainLyrics.split('\n').map(s => ({ t: 0, text: s.trim() })) };
    return 'none';
  }

  // Wraps every line to the screen once, so frames only look up where each one sits.
  function layout(g, l) {
    if (l.height != null) return;
    g.font = font(700, 62);
    let y = 0;
    l.lines.forEach(line => {
      line.rows = [];
      let cur = '';
      line.text.split(' ').forEach(word => {
        const next = cur ? cur + ' ' + word : word;
        if (cur && g.measureText(next).width > LYRIC_W) {
          line.rows.push(cur);
          cur = word;
        } else cur = next;
      });
      if (cur) line.rows.push(cur);
      line.widths = line.rows.map(r => g.measureText(r).width);
      line.y = y;
      y += Math.max(1, line.rows.length) * LINE + BLOCK;
    });
    l.height = y;
  }

  function lineAt(l, at) {
    let i = -1;
    while (i + 1 < l.lines.length && l.lines[i + 1].t <= at) i++;
    return i;
  }

  // How far through its line the singing is, 0-1. LRCLIB times only the start of each
  // line, so the sweep runs at about singing pace and waits at the end.
  function sweep(l, i, at) {
    const line = l.lines[i], next = l.lines[i + 1];
    const gap = next ? next.t - line.t : 5;
    const span = line.text ? Math.min(gap, line.text.length * 0.09 + 1) : gap;
    return Math.max(0, Math.min(1, (at - line.t) / Math.max(0.5, span)));
  }

  // ---- playlists ------------------------------------------------------------

  function loadPlaylists() {
    if (Date.now() - loadedAt < 5 * 60e3) return;
    loadedAt = Date.now();
    const got = [];
    const page = path => Music.api('GET', path).then(d => {
      d.items.forEach(p => {
        if (!p) return;
        // Since 2026 Spotify counts the songs only in playlists you own.
        const n = (p.items || p.tracks || {}).total, by = (p.owner && p.owner.display_name) || 'Spotify';
        const count = n != null ? n + (n === 1 ? ' song' : ' songs') : '';
        got.push({
          id: p.id, uri: p.uri, name: p.name,
          image: pick(p.images, COVER), big: pick(p.images, 260),
          sub: count || 'By ' + by, about: by + (count ? '  •  ' + count : ''),
        });
      });
      return d.next && got.length < 200 ? page(d.next.slice(d.next.indexOf('/v1/') + 3)) : null;
    });
    Promise.all([
      Music.api('GET', '/me/tracks?limit=1').then(d => {
        const sub = d.total + (d.total === 1 ? ' song' : ' songs');
        return { liked: true, name: 'Liked Songs', sub, about: sub };
      }, () => null),
      page('/me/playlists?limit=50'),
    ]).then(([liked]) => {
      playlists = (liked ? [liked] : []).concat(got);
      // Logins from before this screen didn't ask to read the library.
      note = liked ? '' : 'Log in to Spotify again in Settings > Phone setup to see Liked Songs and private playlists';
      shelf = Math.min(shelf, Math.max(0, playlists.length - 1));
    }, err => {
      loadedAt = 0;
      note = "Couldn't load your playlists: " + err.message;
    });
  }

  function openList(p) {
    list = { p, tracks: [], next: 0, busy: false, error: '', back: null };
    row = -1;
    listBtn = 0;
    listPos = 0;
    view = 'list';
    more();
    if (p.liked) list.back = backdrop('hsl(255,60%,38%)');
    else if (p.image) {
      const l = list, img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => { l.back = backdrop(colourOf(img)); };
      img.src = p.image;
    }
  }

  function more() {
    const l = list;
    if (l.busy || l.next == null) return;
    l.busy = true;
    const path = l.p.liked ? '/me/tracks?limit=50&offset=' + l.next : '/playlists/' + l.p.id + '/items?limit=100&offset=' + l.next;
    Music.api('GET', path).then(d => {
      // A playlist's songs come as `item` since 2026; Liked Songs still as `track`.
      d.items.forEach(i => {
        const t = i.item || i.track;
        if (!t || t.type !== 'track' || t.is_local) return;
        l.tracks.push({
          id: t.id, uri: t.uri, name: t.name, ms: t.duration_ms,
          artists: t.artists.map(a => a.name).join(', '),
          album: t.album ? t.album.name : '',
          thumb: t.album && pick(t.album.images, THUMB),
        });
      });
      l.next = d.next ? l.next + d.items.length : null;
      l.busy = false;
    }, err => {
      console.error('spotify list', err.message);
      l.busy = false;
      l.next = null;
      if (!l.tracks.length) l.error = "Spotify won't list the songs in playlists you don't own, but Play and Shuffle work";
    });
  }

  // what: 'play', 'shuffle' or the row of a song.
  function start(what) {
    const p = list.p, uris = list.tracks.map(t => t.uri);
    if (p.liked && !uris.length) return say(list.next == null ? 'No Liked Songs yet' : 'Still loading your Liked Songs');
    const pos = what === 'shuffle' ? Math.floor(Math.random() * uris.length) : what === 'play' ? 0 : what;
    // Liked Songs has no context to play from, so it plays the songs loaded so far.
    const body = p.liked ? { uris, offset: { position: pos } } : { context_uri: p.uri };
    if (!p.liked && what !== 'play' && uris.length) body.offset = { uri: uris[pos] };
    view = 'player';
    focus = 'controls';
    btn = 2;
    Music.api('PUT', '/me/player/play', body)
      .then(() => what === 'play' || what === 'shuffle' ? Music.api('PUT', '/me/player/shuffle?state=' + (what === 'shuffle')) : null)
      .then(() => setTimeout(Music.poll, 600), err => say("Couldn't play: " + err.message));
  }

  // ---- drawing --------------------------------------------------------------

  function drawBack(g, b) {
    if (fade < 1 && oldBack && b === back) {
      g.drawImage(oldBack, 0, 0);
      g.globalAlpha = fade;
    }
    if (b) g.drawImage(b, 0, 0);
    else {
      g.fillStyle = BG;
      g.fillRect(0, 0, W, H);
    }
    g.globalAlpha = 1;
  }

  function bar(g, x, y, w, now) {
    ICONS.rounded(g, x, y - 3, w, 6, 3);
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.fill();
    if (!now.duration) return;
    const at = w * now.progress / now.duration;
    ICONS.rounded(g, x, y - 3, Math.max(6, at), 6, 3);
    g.fillStyle = '#ffffff';
    g.fill();
    g.beginPath();
    g.arc(x + at, y, 9, 0, Math.PI * 2);
    g.fill();
  }

  function pill(g, label, kind, x, cy, focused, filled) {
    g.font = font(700, 26);
    const w = g.measureText(label).width + (kind ? 92 : 64);
    ICONS.rounded(g, x, cy - 30, w, 60, 30);
    g.fillStyle = focused ? '#ffffff' : filled ? GREEN : 'rgba(255,255,255,0.12)';
    g.fill();
    const ink = focused || filled ? '#000000' : '#ffffff';
    if (kind) icon(g, kind, x + 44, cy, 28, ink);
    g.fillStyle = ink;
    g.fillText(label, x + (kind ? 70 : 32), cy + 9);
    return w;
  }

  function drawControls(g, now, x, cy) {
    const on = focus === 'controls';
    CONTROLS.forEach((name, i) => {
      const f = on && btn === i;
      if (name === 'lyrics') return (x += 20 + pill(g, 'Lyrics', 'lyrics', x + 20, cy, f) + 20);
      if (name === 'speaker') return pill(g, now.speaker === 'tv' ? 'On TV' : 'On Echo Dot', 'speaker', x, cy, f);
      if (name === 'toggle') {
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(x + 44, cy, 44, 0, Math.PI * 2);
        g.fill();
        if (f) {
          g.strokeStyle = '#ffffff';
          g.lineWidth = 4;
          g.beginPath();
          g.arc(x + 44, cy, 54, 0, Math.PI * 2);
          g.stroke();
        }
        icon(g, now.playing ? 'pause' : 'play', x + 44, cy, 36, '#000000');
        return (x += 88 + 36);
      }
      const active = (name === 'shuffle' && now.shuffle) || (name === 'repeat' && now.repeat !== 'off');
      if (f) {
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(x + 32, cy, 32, 0, Math.PI * 2);
        g.fill();
      }
      const ink = f ? '#000000' : active ? GREEN : 'rgba(255,255,255,0.8)';
      icon(g, name, x + 32, cy, 34, ink);
      if (name === 'repeat' && now.repeat === 'track') text(g, '1', x + 28, cy + 5, 800, 13, ink);
      if (active && !f) {
        g.fillStyle = GREEN;
        g.beginPath();
        g.arc(x + 32, cy + 30, 3.5, 0, Math.PI * 2);
        g.fill();
      }
      x += 64 + 36;
    });
  }

  function drawShelf(g) {
    text(g, 'Your playlists', 120, SHELF_Y - 30, 700, 32, '#ffffff');
    if (note) text(g, note, 400, SHELF_Y - 30, 400, 22, DIM, W - 520);
    if (!playlists.length) return text(g, loadedAt ? 'Loading…' : '', 120, SHELF_Y + 60, 400, 26, DIM);
    const step = COVER + GAP;
    playlists.forEach((p, i) => {
      const x = 120 + (i - shelfPos) * step;
      if (x > W || x + COVER < 0) return;
      const c = p.liked ? likedCover(COVER) : cover(p.image, COVER);
      if (c) g.drawImage(c, x, SHELF_Y);
      else blank(g, x, SHELF_Y, COVER);
      const f = focus === 'shelf' && i === shelf;
      if (f) {
        ICONS.rounded(g, x - 8, SHELF_Y - 8, COVER + 16, COVER + 16, 14);
        g.strokeStyle = '#ffffff';
        g.lineWidth = 4;
        g.stroke();
      }
      text(g, p.name, x, SHELF_Y + COVER + 40, 700, 24, f ? '#ffffff' : 'rgba(255,255,255,0.85)', COVER);
      text(g, p.sub, x, SHELF_Y + COVER + 72, 400, 21, 'rgba(255,255,255,0.55)', COVER);
    });
  }

  function drawPlayer(g, now) {
    drawBack(g, back);
    if (logo) g.drawImage(logo, 120, 46);
    text(g, 'Spotify', 182, 82, 700, 30, '#ffffff');
    if (now.status && !now.track) text(g, now.status, W - 120 - 900, 82, 400, 22, DIM, 900);

    const ax = 120, ay = 130;
    if (art) g.drawImage(art, ax - PAD, ay - PAD);
    else blank(g, ax, ay, ART);

    const x = ax + ART + 90, w = W - x - 120, t = now.track;
    text(g, (now.playing ? 'PLAYING ON ' : 'PAUSED ON ') + (now.speaker === 'tv' ? 'TV' : 'ECHO DOT'), x, 215, 700, 22, now.playing ? GREEN : DIM);
    if (t) {
      text(g, t.name, x, 300, 800, 72, '#ffffff', w);
      text(g, t.artists, x, 356, 500, 36, 'rgba(255,255,255,0.8)', w);
      text(g, t.album, x, 402, 400, 28, 'rgba(255,255,255,0.5)', w);
    } else {
      text(g, 'Nothing playing', x, 300, 800, 72, '#ffffff');
      text(g, 'Pick a playlist below', x, 356, 500, 36, 'rgba(255,255,255,0.8)');
    }
    bar(g, x, 470, w, now);
    text(g, time(now.progress), x, 510, 400, 22, DIM);
    g.textAlign = 'right';
    text(g, time(now.duration), x + w, 510, 400, 22, DIM);
    g.textAlign = 'left';
    drawControls(g, now, x - 8, 600);
    drawShelf(g);
  }

  function drawList(g, now) {
    drawBack(g, list.back);
    const p = list.p, c = p.liked ? likedCover(260) : cover(p.big, 260);
    if (c) g.drawImage(c, 120, 60);
    else blank(g, 120, 60, 260);
    const x = 430, w = W - x - 120;
    text(g, 'Playlist', x, 130, 500, 24, 'rgba(255,255,255,0.8)');
    text(g, p.name, x, 215, 800, 76, '#ffffff', w);
    text(g, p.about, x, 262, 400, 26, 'rgba(255,255,255,0.7)', w);
    const bx = x + pill(g, 'Play', 'play', x, 330, row < 0 && listBtn === 0, true) + 20;
    pill(g, 'Shuffle', 'shuffle', bx, 330, row < 0 && listBtn === 1);

    if (!list.tracks.length) return text(g, list.error || (list.next == null ? 'No songs here yet' : 'Loading…'), 120, LIST_Y + 60, 400, 28, DIM, W - 240);
    g.save();
    g.beginPath();
    g.rect(0, LIST_Y - 16, W, H - LIST_Y + 16);
    g.clip();
    const id = now.track && now.track.id;
    for (let i = Math.max(0, Math.floor(listPos)); i < Math.min(list.tracks.length, listPos + ROWS + 1); i++) {
      const t = list.tracks[i], y = LIST_Y + (i - listPos) * ROW, playing = t.id === id;
      if (i === row) {
        ICONS.rounded(g, 100, y - 4, W - 200, ROW - 4, 10);
        g.fillStyle = 'rgba(255,255,255,0.14)';
        g.fill();
      }
      if (playing) {
        // A little equaliser in place of the number, moving while it plays.
        g.fillStyle = GREEN;
        for (let k = 0; k < 3; k++) {
          const h = now.playing ? 8 + 14 * Math.abs(Math.sin(clock * (5 + k * 1.7) + k)) : 8;
          g.fillRect(142 + k * 9, y + 50 - h, 5, h);
        }
      } else {
        g.textAlign = 'right';
        text(g, String(i + 1), 170, y + 46, 400, 24, DIM);
        g.textAlign = 'left';
      }
      const th = cover(t.thumb, THUMB);
      if (th) g.drawImage(th, 200, y + 8);
      else blank(g, 200, y + 8, THUMB);
      text(g, t.name, 284, y + 36, 600, 28, playing ? GREEN : '#ffffff', 680);
      text(g, t.artists, 284, y + 68, 400, 22, DIM, 680);
      text(g, t.album, 1010, y + 48, 400, 24, DIM, 560);
      g.textAlign = 'right';
      text(g, time(t.ms), W - 140, y + 48, 400, 24, DIM);
      g.textAlign = 'left';
    }
    g.restore();
  }

  function dots(g, x, y, f) {
    for (let k = 0; k < 3; k++) {
      const on = Math.max(0, Math.min(1, f * 3 - k));
      g.fillStyle = on ? 'rgba(255,255,255,' + (0.4 + 0.6 * on) + ')' : DARK;
      g.beginPath();
      g.arc(x + 14 + k * 44, y + 38, 12, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Spotify's look: the cover's colour, sung lines in white, the rest in shadow, and the
  // line being sung filling in from the left.
  function drawLyrics(g, now) {
    if (fade < 1) {
      g.fillStyle = oldTone;
      g.fillRect(0, 0, W, H);
      g.globalAlpha = fade;
    }
    g.fillStyle = tone;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;

    const l = lyrics;
    if (l && l.lines) {
      const at = now.progress / 1000 + LEAD + offset, cur = l.synced ? lineAt(l, at) : l.lines.length;
      g.font = font(700, 62);
      l.lines.forEach((line, i) => {
        const y = LYRIC_Y + line.y - lyricsY, h = Math.max(1, line.rows.length) * LINE;
        if (y > H || y + h < 0) return;
        // Lines fade out under the song's name at the top and the bar at the bottom.
        g.globalAlpha = Math.max(0, Math.min(1, (y - 150) / 110, (H - 120 - y) / 140));
        if (!line.rows.length) {
          if (i === cur) dots(g, LYRIC_X, y, sweep(l, i, at));
        } else if (i !== cur) {
          g.fillStyle = i < cur ? DIM : DARK;
          line.rows.forEach((r, k) => g.fillText(r, LYRIC_X, y + k * LINE + 58));
        } else {
          let lit = sweep(l, i, at) * line.widths.reduce((a, b) => a + b, 0);
          line.rows.forEach((r, k) => {
            const by = y + k * LINE + 58, part = Math.min(line.widths[k], lit);
            lit -= part;
            g.fillStyle = DARK;
            g.fillText(r, LYRIC_X, by);
            if (part <= 0) return;
            g.save();
            g.beginPath();
            g.rect(LYRIC_X, by - 70, part, LINE + 10);
            g.clip();
            g.fillStyle = '#ffffff';
            g.fillText(r, LYRIC_X, by);
            g.restore();
          });
        }
      });
      g.globalAlpha = 1;
    } else {
      const say = l === 'instrumental' ? 'Instrumental' : l === 'loading' ? 'Finding the lyrics…' : now.track ? 'No lyrics for this song yet' : 'Nothing playing';
      g.textAlign = 'center';
      text(g, say, W / 2, H / 2, 700, 62, '#ffffff');
      if (l === 'none') text(g, 'Lyrics come from LRCLIB, where anyone can add them', W / 2, H / 2 + 60, 400, 28, DIM);
      g.textAlign = 'left';
    }

    if (art) g.drawImage(art, PAD, PAD, ART, ART, 120, 50, 88, 88);
    if (now.track) {
      text(g, now.track.name, 232, 88, 700, 32, '#ffffff', 1200);
      text(g, now.track.artists, 232, 124, 500, 24, 'rgba(255,255,255,0.75)', 1200);
    }
    bar(g, 120, H - 70, W - 240, now);
    text(g, time(now.progress), 120, H - 30, 400, 22, DIM);
    g.textAlign = 'right';
    text(g, time(now.duration), W - 120, H - 30, 400, 22, DIM);
    g.textAlign = 'center';
    text(g, 'OK  play/pause      ←  →  skip      ↑  ↓  lyrics timing      BACK  player', W / 2, H - 30, 500, 22, DIM);
    if (l && l.lines && !l.synced) text(g, "These lyrics aren't timed, so they scroll with the song", W / 2, 124, 400, 22, DIM);
    g.textAlign = 'left';
  }

  function drawToast(g) {
    const a = Math.min(1, 3 - (clock - toastAt));
    if (a <= 0 || !toast) return;
    g.globalAlpha = a;
    g.font = font(600, 26);
    const w = g.measureText(toast).width + 64;
    ICONS.rounded(g, (W - w) / 2, 24, w, 60, 30);
    g.fillStyle = '#ffffff';
    g.fill();
    g.fillStyle = '#000000';
    g.textAlign = 'center';
    g.fillText(toast, W / 2, 63);
    g.textAlign = 'left';
    g.globalAlpha = 1;
  }

  // ---- screen ---------------------------------------------------------------

  function enter(arg) {
    view = (arg && arg.view) || 'player';
    focus = 'controls';
    btn = 2;
    Music.poll();
    loadPlaylists();
  }

  // Covers and backdrops are big; the browser's cache brings them back quickly.
  function leave() {
    art = back = oldBack = list = null;
    shown = undefined;
    covers.clear();
  }

  function update(dt) {
    const now = Music.now();
    if ((now.track ? now.track.id : null) !== shown) follow(now);
    fade = Math.min(1, fade + dt * 2.5);
    const ease = Math.min(1, dt * 10);
    shelfPos += (Math.max(0, Math.min(shelf - 2, playlists.length - SHOWN)) - shelfPos) * ease;
    if (list) listPos += (Math.max(0, Math.min(row - 3, list.tracks.length - ROWS)) - listPos) * ease;
    const l = lyrics;
    if (view !== 'lyrics' || !l || !l.lines) return;
    layout(ctx, l);
    const at = now.progress / 1000 + LEAD + offset;
    const target = l.synced
      ? l.lines[Math.max(0, lineAt(l, at))].y
      : (now.duration ? now.progress / now.duration : 0) * Math.max(0, l.height - H / 2);
    // A new song's lyrics start in place rather than scrolling from the last one's.
    if (scrolled !== l) {
      scrolled = l;
      lyricsY = target;
    }
    lyricsY += (target - lyricsY) * Math.min(1, dt * 6);
  }

  function draw(g) {
    const now = Music.now();
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    if (view === 'lyrics') drawLyrics(g, now);
    else if (view === 'list') drawList(g, now);
    else drawPlayer(g, now);
    drawToast(g);
  }

  function key(k) {
    if (view === 'lyrics') {
      if (k === 'back') view = 'player';
      else if (k === 'ok') Music.act('toggle');
      else if (k === 'left') Music.act('prev');
      else if (k === 'right') Music.act('next');
      else if (k === 'up' || k === 'down') {
        offset += k === 'up' ? 0.5 : -0.5;
        say(offset ? 'Lyrics ' + Math.abs(offset) + 's ' + (offset > 0 ? 'earlier' : 'later') : 'Lyrics back on time');
      }
      return;
    }
    if (view === 'list') {
      const n = list.tracks.length;
      if (k === 'back') {
        view = 'player';
        focus = 'shelf';
      } else if (k === 'up') row = Math.max(-1, row - 1);
      else if (k === 'down') row = Math.min(n - 1, row + 1);
      else if (row < 0 && (k === 'left' || k === 'right')) listBtn = k === 'left' ? 0 : 1;
      else if (k === 'ok') start(row < 0 ? (listBtn ? 'shuffle' : 'play') : row);
      if (row > n - 12) more();
      return;
    }
    if (k === 'back') {
      if (focus === 'shelf') focus = 'controls';
      else App.home();
    } else if (focus === 'controls') {
      if (k === 'left') btn = Math.max(0, btn - 1);
      else if (k === 'right') btn = Math.min(CONTROLS.length - 1, btn + 1);
      else if (k === 'down' && playlists.length) focus = 'shelf';
      else if (k === 'ok') {
        if (CONTROLS[btn] === 'lyrics') view = 'lyrics';
        else Music.act(CONTROLS[btn]);
      }
    } else if (k === 'left') shelf = Math.max(0, shelf - 1);
    else if (k === 'right') shelf = Math.min(playlists.length - 1, shelf + 1);
    else if (k === 'up') focus = 'controls';
    else if (k === 'ok') openList(playlists[shelf]);
  }

  return { enter, leave, update, draw, key };
})();
