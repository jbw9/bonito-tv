// Phones as remotes and game controllers. jam/index.html's Remote and Games tabs talk
// to the TV over Supabase Realtime broadcast: a websocket, so a press lands in a tenth
// of a second, where the jam's request rows (read from a table) would feel laggy.
// Nothing is stored; the TV broadcasts what it's showing and phones send presses back.
const Phones = (() => {
  const TOPIC = 'realtime:tv-' + ROOM; // this TV's own room (js/main.js)
  // Phone setup (a Spotify login among it) goes over a channel of its own, named by a
  // key that only the setup QR code carries, so guests who scanned the room's code
  // can't listen in or send one.
  const SETUP_KEY = Platform.load('setup-key', null) || (() => {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => (n % 36).toString(36)).join('');
    Platform.save('setup-key', key);
    return key;
  })();
  const SETUP = 'realtime:setup-' + SETUP_KEY;
  const KEYS = ['up', 'down', 'left', 'right', 'ok', 'back'];
  let ws = null, joined = false, setupJoined = false, ref = 0, sent = '', sentAt = 0, shownAt = 0, vol = null, volAt = -1e9;
  let heardAt = 0, retry = null, joins = {}, fails = 0; // join ref -> topic
  const held = {}; // arrows held on a phone: when they last went down or repeated

  function enabled() {
    return !!(CONFIG.jamUrl && CONFIG.supabaseUrl);
  }

  // The jam page for this TV's room, opened on a tab: 'remote', 'spotify' or 'games'.
  // 'setup' is the setup page next to it (setup/index.html).
  function url(tab) {
    if (tab === 'setup') return new URL('../setup/?room=' + ROOM + '#' + SETUP_KEY, CONFIG.jamUrl).href;
    return CONFIG.jamUrl + '?room=' + ROOM + (tab ? '#' + tab : '');
  }

  function raw(msg) {
    msg.ref = String(++ref);
    ws.send(JSON.stringify(msg));
    return msg.ref;
  }

  function send(event, payload) {
    const msg = { type: 'broadcast', event, payload };
    if (joined) raw({ topic: TOPIC, event: 'broadcast', payload: msg });
    if (setupJoined && App.current === App.screens.setup && (event === 'state' || event === 'setup-saved')) raw({ topic: SETUP, event: 'broadcast', payload: msg });
  }

  // A fresh socket after `wait` ms. A dead socket's own close can come late or never.
  function restart(wait) {
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    ws = null;
    joined = setupJoined = false;
    clearTimeout(retry);
    retry = setTimeout(connect, wait);
  }

  // 3s, doubling to a minute while Realtime keeps refusing, so a TV left on can't
  // reconnect thousands of times a day against the project's quota.
  function backoff() {
    restart(Math.min(3000 * 2 ** fails++, 60000));
  }

  function connect() {
    ws = new WebSocket(CONFIG.supabaseUrl.replace(/^http/, 'ws') + '/realtime/v1/websocket?vsn=1.0.0&apikey=' + encodeURIComponent(CONFIG.supabaseKey));
    heardAt = Date.now();
    ws.onopen = () => {
      joins = {};
      [TOPIC, SETUP].forEach(topic => { joins[raw({ topic, event: 'phx_join', payload: { config: { broadcast: { self: false }, presence: { key: '' }, private: false } } })] = topic; });
    };
    ws.onmessage = m => {
      heardAt = Date.now();
      const msg = JSON.parse(m.data);
      const ours = msg.topic === TOPIC || msg.topic === SETUP;
      if (msg.event === 'phx_reply' && joins[msg.ref] === msg.topic && msg.payload.status === 'ok') {
        if (msg.topic === TOPIC) joined = true;
        else setupJoined = true;
        sent = '';
        fails = 0;
      } else if (ours && (msg.event === 'phx_error' || msg.event === 'phx_close' || (msg.event === 'phx_reply' && joins[msg.ref]))) {
        backoff(); // a channel the server dropped or wouldn't join
      } else if (msg.event === 'broadcast') {
        const event = msg.payload.event;
        if (event === 'hello' || (event === 'setup') === (msg.topic === SETUP)) receive(event, msg.payload.payload || {});
      }
    };
    ws.onclose = backoff;
  }

  function leaveInput() {
    if (App.current === App.screens.input) Platform.hideInput();
  }

  function receive(event, p) {
    // Phones address the app they last heard from (other apps may have their own link), and
    // presses queued up while the launcher was hidden behind another app are dropped.
    if (p.app && p.app !== 'launcher') return;
    if (event !== 'hello' && (document.hidden || performance.now() - shownAt < 1000)) return;
    if (event === 'hello') sent = '';
    else if (event === 'key' && KEYS.indexOf(p.k) >= 0) {
      if (p.down === false) {
        delete held[p.k];
        releaseKey(p.k);
      } else {
        if (p.k !== 'ok' && p.k !== 'back') held[p.k] = performance.now();
        pressKey(p.k, !!p.repeat, true);
      }
    } else if (event === 'jam-request') Jam.poll();
    else if (event === 'open') {
      if (!playableApps().some(a => a.game && a.key === p.game)) return;
      leaveInput();
      lastKey = performance.now();
      App.go(p.game);
    } else if (event === 'type') {
      lastKey = performance.now();
      if (!App.current.type) return;
      // Capped, as each letter is a key event and any phone can send any number.
      for (let i = 0; i < Math.min(p.back | 0, 100); i++) App.current.type('\b');
      String(p.text || '').slice(0, 100).split('').forEach(ch => App.current.type(ch));
      if (p.enter) App.current.type('\n');
    } else if (event === 'volume') {
      vol = Platform.volume(p.change);
      volAt = performance.now();
    } else if (event === 'home') {
      leaveInput();
      lastKey = performance.now();
      App.home();
    } else if (App.current.phone) App.current.phone(event, p);
  }

  // What phones need to draw their tabs: the screen, the games to pick from, and the
  // open game's own state (players, round). Sent on change, and every 20s so phones
  // can tell the TV is on.
  // A held arrow repeats every 110ms on the phone, so one gone quiet for a second lost
  // its release to a dropped socket, and is let go rather than left steering.
  function releaseStale() {
    Object.keys(held).forEach(k => {
      if (performance.now() - held[k] < 1000) return;
      delete held[k];
      releaseKey(k);
    });
  }

  function publish() {
    const state = {
      app: 'launcher',
      volume: Platform.volume(),
      screen: Object.keys(App.screens).find(n => App.screens[n] === App.current),
      games: playableApps().filter(a => a.group === 'games').map(a => ({ key: a.key, name: a.name, multi: a.multi || false, keyboard: !!a.keyboard })),
      game: App.current.phoneState ? App.current.phoneState() : null,
    };
    const json = JSON.stringify(state);
    if (json === sent && Date.now() - sentAt < 20000) return;
    sent = json;
    sentAt = Date.now();
    send('state', state);
  }

  function start() {
    if (!enabled()) return;
    connect();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      shownAt = performance.now();
      sent = ''; // phones learn straight away that the launcher is back in front
      // Heartbeats are answered every 25s, so a socket silent for longer died while
      // the TV was asleep or in another app, even if it still looks open.
      if (Date.now() - heardAt > 30000) restart(0);
    });
    setInterval(() => {
      releaseStale();
      publish();
    }, 250);
    // Realtime drops sockets that go quiet for a minute.
    setInterval(() => {
      if (Date.now() - heardAt > 60000) restart(0);
      else if (ws && ws.readyState === 1) raw({ topic: 'phoenix', event: 'heartbeat', payload: {} });
    }, 25000);
  }

  // The volume for a moment after a phone changes it, as the TV shows no bar of its own.
  function draw(g) {
    if (!vol || performance.now() - volAt > 2000) return;
    const x = W / 2 - 260, y = 70;
    g.fillStyle = 'rgba(10,12,14,0.85)';
    roundRectPath(g, x, y, 520, 76, 38);
    g.fill();
    drawText(g, vol.muted ? 'MUTED' : 'VOLUME ' + vol.level, x + 40, y + 38 - 3.5 * 4, 4, '#ffffff', { style: 'thin' });
    g.fillStyle = 'rgba(255,255,255,0.2)';
    g.fillRect(x + 260, y + 34, 220, 8);
    g.fillStyle = vol.muted ? '#7d838c' : '#ffffff';
    g.fillRect(x + 260, y + 34, 220 * Math.min(100, vol.level) / 100, 8);
  }

  return { start, enabled, url, draw, send, live: () => joined };
})();
