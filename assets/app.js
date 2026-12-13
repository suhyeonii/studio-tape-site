// Studio Tape landing page: scroll drives the pinned deck, the LCD counter, the fader animation and the fade-ins. No libraries.
(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var all = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var clamp = function (x, a, b) { return Math.min(b, Math.max(a, x)); };
  var ease = function (t) { return t * t * (3 - 2 * t); };

  var stage = $('.stage'), pin = $('#pin'), fr = $('#frame'), deck = $('#deck'), cv = $('#ripple'), snd = $('#snd'), bgm = $('#bgm');
  // phones (narrow, or a short touch screen): a plain scrolling page with the deck stuck at the top; no paging, no monitor. The CSS follows the .flow class set here
  var flowQ = matchMedia('(max-width: 700px), (pointer: coarse) and (max-height: 500px)'), flow = flowQ.matches;
  document.documentElement.classList.toggle('flow', flow);
  var phase = 0, ready = false;   // 0 empty deck · 1 tape in · 2 playing

  // ---- the deck: pictures of the real deck (made by site-capture/), played one after another on one canvas:
  //      empty → tape goes in → PLAY goes down and the reels spin up → reels turn (loop) → deck turns to its side → two switches go up → reels turn (loop)
  var FPS = 30, F = {}, loaded = {}, lastImg = null, DORDER = ['5-lp', '5-reel', '5-reelblack', '5-lp-loop', '5-reel-loop', '5-reelblack-loop'], order = ['0-empty', '0-face', '1-list', '1-insert', '2-play', '2-loop', '3-turn', '3-fx', '3-loop', '4-field', '4-back', '7-peek', '7-peekloop', '7-unpeek', '8-rest', '8-loop'], g2 = deck.getContext('2d');
  var TURN = ['3-turn', '3-fx', '3-loop', '4-field', '4-back'];   // what the turn to its side needs: it starts once these are in, the rest still loading
  var mode = 'empty', modeT = 0, tp = 0, shown = false, lastKey = '', lastTs = 0;
  // the pictures come a part at a time, when that part of the show is near (69 MB at once was too much for a first visit):
  // the first scene now; PLAY and the reels next; the turn to its side and the rest once PLAY is asked for or the page is scrolled; the other decks near their section
  var FIRST = ['0-empty', '0-face', '1-list', '1-insert', '2-play', '2-loop'], REST = order.filter(function (k) { return FIRST.indexOf(k) < 0; });
  var queued = {}, chain = Promise.resolve();
  function need(names) {
    var m = window.FRAMES;   // (the frame counts are written into the page by build.py: a fetch of a json file does not work when the page is opened from disk)
    names.forEach(function (name) {
      if (queued[name] || !m[name]) return; queued[name] = true;
      chain = chain.then(function () {
        return Promise.all(Array.apply(null, Array(m[name])).map(function (_, i) {
          return new Promise(function (ok) {
            var im = new Image(), tries = 0, url = '../frames/' + name + '/' + String(i + 1).padStart(3, '0') + '.webp?v=' + m.v;
            im.onload = function () { ok(im); };
            im.onerror = function () { if (tries++ < 5) setTimeout(function () { im.src = url + '&r=' + tries; }, 300 * tries); else ok(im); };   // a dropped request is asked again; one that never comes is skipped when drawing
            im.src = url;
          });
        })).then(function (a) { F[name] = a; loaded[name] = true; if (name === '0-empty') { ready = true; onScroll(); } });
      });
    });
  }
  need(FIRST);
  function show(name, i) {   // draws a frame; frames ahead are decoded early so the draw never waits
    var a = F[name]; if (!a) return; i = clamp(i, 0, a.length - 1); lastImg = a[i];
    var key = name + i; if (key === lastKey) return; lastKey = key;
    if (!a[i].naturalWidth) return;
    // the canvas is made as large as it is shown (not left at the picture's size for the browser to shrink by CSS: that gave stair-stepped edges once the deck got smaller)
    var d = Math.min(2, devicePixelRatio || 1), w = Math.round(deck.clientWidth * d) || a[i].naturalWidth, h = Math.round(deck.clientHeight * d) || a[i].naturalHeight;
    if (deck.width !== w || deck.height !== h) { deck.width = w; deck.height = h; }
    g2.imageSmoothingEnabled = true; g2.imageSmoothingQuality = 'high';
    g2.clearRect(0, 0, w, h); g2.drawImage(a[i], 0, 0, w, h);
    for (var j = 1; j <= 3; j++) if (a[i + j] && a[i + j].decode) a[i + j].decode().catch(function () {});
  }
  function enter(m, ts) { mode = m; modeT = ts; }
  // the show runs by itself, with a few seconds between the steps: the tape goes in, PLAY goes down, the deck turns to its side, FIELD goes up, the deck turns back
  var T_MONITOR = 5000, T_INSERT = 1400, T_SIDE = 2000, T_FIELD = 700;   // ms: wait before the tape goes in / before the turn / before FIELD
  function player(ts) {
    requestAnimationFrame(player);
    var f = Math.floor((ts - modeT) * FPS / 1000), dt = Math.min(0.1, (ts - lastTs) / 1000); lastTs = ts;
    if ((mode === 'loop' || mode === 'seated') && tapeOut()) { tapeBack = mode; tapeDir = null; tpos = F['1-insert'].length - 1; if (mode === 'loop') mech(false); enter('tape', ts); }
    if (playReq) need(REST);   // (PLAY asked for: the reels' run and the turn next)
    var all = order.every(function (k) { return loaded[k]; });
    if (mode === 'empty') {
      show('0-empty', 0); if (!loaded['0-empty']) modeT = ts;
      if (loaded['0-face'] && loaded['1-list'] && loaded['1-insert'] && ts - modeT > T_INSERT) enter(reduce ? 'hold' : 'face', ts);   // the empty deck rests turned, as in the app; it comes round to the front to take the tape
    }
    else if (mode === 'face') { show('0-face', f); if (f >= F['0-face'].length - 1) { enter('list', ts); clack('key', 0.5); } }
    else if (mode === 'list') {   // the list key: the deck steps back and the row of cases comes up over it; through the tapes and back, the one in the middle picked: into the deck
      f = Math.floor((ts - modeT) * 15 / 1000); show('1-list', f);   // (15 pictures a second)
      if (f >= 150 && phase < 1) { phase = 1; pin.classList.add('p1'); clack('insert'); }
      if (f >= F['1-list'].length - 1) { phase = 1; pin.classList.add('p1'); enter('seated', ts); }
    }
    else if (mode === 'hold') show('1-insert', 1e9);   // reduced motion: the tape is in, nothing moves
    else if (mode === 'insert') { show('1-insert', f); if (f >= F['1-insert'].length - 1) enter('seated', ts); }
    else if (mode === 'seated') { show('1-list', 1e9); pin.classList.add('ask'); if (!seatAt) seatAt = ts; if (!playReq && ts - seatAt > 10000) { playReq = true; music(); }   /* nobody pressed PLAY for 10 s: it starts by itself (the browser may keep the music back until a click: the sound key then asks) */ if (playReq && loaded['2-play'] && loaded['2-loop']) { pin.classList.remove('ask'); enter('play', ts); phase = 2; pin.classList.add('p2'); clack('play'); mech(true); } }   // the show waits here until the visitor presses PLAY
    else if (mode === 'tape') {   // the tape beat: the insert pictures run backwards (eject) and forwards again (the pick, or leaving the page)
      var last = F['1-insert'].length - 1, out = tapeOut();
      if (out !== tapeDir) { tapeDir = out; clack(out ? 'key' : 'insert'); }
      tpos = clamp(tpos + (out ? -dt : dt) * FPS, 0, last); show('1-insert', Math.round(tpos));
      if (!out && tpos >= last) { if (tapeBack === 'loop') { mech(true); enter('loop', ts); } else enter('seated', ts); }
    }
    else if (mode === 'play') { show('2-play', f); if (f >= F['2-play'].length) enter('loop', ts); }
    else if (mode === 'loop') {
      show('2-loop', f % F['2-loop'].length);
      if (!shown && TURN.every(function (k) { return loaded[k]; }) && !demoName && ts - modeT > T_SIDE) { tp = 0; enter('turnfwd', ts); }
      if (shown && !demoName && !ds && !reduce && ts - modeT > 1500) enter('torest', ts);   // nothing to show on it: it rests turned again
      if (shown) monitorDue(ts);   // 1 s after the monitor is up (its fade is 1.6 s) the first words come by themselves, unless the reader has moved on
    }
    else if (mode === 'turnfwd') {
      tp += dt * FPS / F['3-turn'].length; show('3-turn', Math.round(Math.min(1, tp) * (F['3-turn'].length - 1)));
      if (tp >= 1) { enter('fx', ts); fxMark = -1; }
    }
    else if (mode === 'fx') {
      show('3-fx', f);
      if (f >= 6 && fxMark < 6) { fxMark = 6; clack('key', 0.4); nrMul = 0.5; hissNow(); }
      if (f >= 16 && fxMark < 16) { fxMark = 16; clack('key', 0.4); pin.classList.add('eqon'); }
      if (f >= F['3-fx'].length) enter('side', ts);
    }
    else if (mode === 'side') {
      var m3 = F['3-loop'].length; show('3-loop', f % m3);
      if (ts - modeT > T_FIELD && f % m3 === m3 - 1) { enter('field', ts); fxMark = -1; }   // the FIELD switch goes up when the reels are at the angle those pictures begin with
    }
    else if (mode === 'field') {
      show('4-field', f);
      if (f >= 8 && fxMark < 8) { fxMark = 8; clack('key', 0.4); field(true); pin.classList.add('fieldon'); }   // the music changes with the switch
      if (f >= F['4-field'].length) enter('back', ts);
    }
    else if (mode === 'back') {
      pin.classList.remove('eqon', 'fieldon');
      show('4-back', f);
      if (f >= F['4-back'].length && all) enter('peek', ts);   // (the right side's pictures may still be coming: it waits, front on, on the last one)   // back in front, then round to its right side (MULTI, X-FEED, TAPE+), back, and it rests turned, playing
    }
    else if (mode === 'peek') { show('7-peek', f); if (f >= F['7-peek'].length) enter('peekloop', ts); }
    else if (mode === 'peekloop') { show('7-peekloop', f); if (f >= F['7-peekloop'].length) enter('unpeek', ts); }
    else if (mode === 'unpeek') { show('7-unpeek', f); if (f >= F['7-unpeek'].length) enter('torest', ts); }
    else if (mode === 'torest') { show('8-rest', f); if (f >= F['8-rest'].length) { shown = true; enter('rest', ts); } }
    else if (mode === 'rest') {   // at rest, turned: a beat that shows something on the deck brings it round to the front first
      show('8-loop', f % F['8-loop'].length);
      if (demoName && demoName !== 'decks' && !reduce) enter('fromrest', ts);   // (the decks beat shows every deck as the app does at rest: turned)
      monitorDue(ts);
    }
    else if (mode === 'fromrest') { var r6 = F['8-rest'].length; show('8-rest', r6 - 1 - f); if (f >= r6) enter('loop', ts); }
    // the decks beat: the cassette, at rest or in front, turns into the other decks one after another, all turned as the app rests them, then comes back
    if (demoName !== 'decks') { if (ds) deckEnd(); }
    else if (!ds && !reduce && (mode === 'loop' || mode === 'seated' || mode === 'rest') && DORDER.every(function (k) { return loaded[k]; })) deckStart(0, ts, lastImg);
    if (ds) deckDraw(ts);
  }
  // ---- the decks beat: while it is open, each deck in turn for 10 s, over and over, in the app's order: the LP, the Ivory and Onyx reel decks (their entrance, then playing; pictures
  //      from the app, 5-*), then the cassette itself; a short dissolve and a key's click between them
  var DX = 200, SHOW = ['5-lp', '5-reel', '5-reelblack', 'cassette'], SHOW_MS = 10000, ds = null, dsImg = null, cards = all('.decks figure');   // ds: { i: the one on show (SHOW), t: since when, from: the picture it dissolves from }
  function deckStart(i, ts, from) { ds = { i: i, t: ts, from: from }; pin.classList.add('decking'); clack('key', 0.3); mark(); }
  function deckEnd() { ds = null; pin.classList.remove('decking'); lastKey = ''; mark(); }
  function deckDraw(ts) {
    var dt = ts - ds.t, p = clamp(dt / DX, 0, 1), k = SHOW[ds.i], img;
    if (dt >= SHOW_MS) { deckStart((ds.i + 1) % SHOW.length, ts, dsImg); return deckDraw(ts); }
    if (k === 'cassette') { var R = F['8-loop']; img = R[Math.floor(dt * FPS / 1000) % R.length]; }   // the cassette turned, playing, as it rests
    else {
      var a = F[k], L = F[k + '-loop'], f = Math.floor(dt * FPS / 1000);
      img = f < a.length ? a[f] : L[(f - a.length) % L.length];   // its entrance once, then playing
    }
    dsImg = img;
    var w = deck.width, h = deck.height; g2.clearRect(0, 0, w, h);
    if (p < 1 && ds.from && ds.from.naturalWidth) { g2.globalAlpha = 1 - p; g2.drawImage(ds.from, 0, 0, w, h); }
    if (img && img.naturalWidth) { g2.globalAlpha = p; g2.drawImage(img, 0, 0, w, h); }
    g2.globalAlpha = 1; lastKey = '';
  }
  function mark() {   // the card of the deck on show
    var id = demoName !== 'decks' ? '' : ds ? SHOW[ds.i].replace('5-', '') : 'cassette';
    (cards || []).forEach(function (c) { c.classList.toggle('act', c.dataset.deck === id); });
  }
  cards.forEach(function (c) { c.addEventListener('click', function () {   // a card: that deck now, for its 10 s, then on round
    if (demoName !== 'decks' || reduce || !ds) return;
    var i = SHOW.indexOf(c.dataset.deck === 'cassette' ? 'cassette' : '5-' + c.dataset.deck);
    if (i >= 0) deckStart(i, performance.now(), dsImg);
  }); });
  function monitorDue(ts) {   // five seconds after the show, the monitor comes in behind the deck (once)
    if (monOn || reduce || flow) return;
    if (!monAt) monAt = ts; else if (ts - monAt > T_MONITOR) { monOn = true; pin.classList.add('mon'); monitor(); setTimeout(function () { if (!flow && scrollY < stage.offsetTop + 8) goTo(1); }, 2600); }
  }
  var tpos = 0, tapeBack = 'loop', tapeDir = null;
  function tapeOut() { return demoName === 'tape' && !!dLis[dI] && dLis[dI].dataset.act !== 'pick'; }
  var fxMark = -1, nrMul = 1, playReq = false; var seatAt = 0;
  var hit = $('#playhit');
  var sh = $('#share');   // phones: the app is for the Mac, so the link is sent on (the system's share sheet); without one the row stays hidden
  if (sh && navigator.share) { sh.parentNode.classList.add('can'); sh.addEventListener('click', function () { navigator.share({ title: document.title, url: location.href.split('?')[0] }).catch(function () {}); }); }
  if (hit) hit.addEventListener('click', function () { unlock({ target: hit }); playReq = true; music(); });   // the click is the gesture the browser wants: the music starts right here

  // the last scene: five seconds after the deck is back in front, a monitor fades in behind it, the deck stays put and sits in the lower right of its desktop: it is an app
  var MON = { w: 1500, h: 1000, right: 1267, bottom: 738, body: 408 }, monOn = false, monAt = 0, lift = 0, beats = all('.intro > .b');   // picture px: where the deck's body ends (right, bottom) and how wide it is
  var DI = beats.findIndex(function (b) { return b.dataset.demo === 'decks'; });   // the section with the other decks (their pictures load one section before it)
  function monitor() {   // the deck stays where it is; the picture is sized and placed so the deck's body ends at its screen's lower right
    var pr = pin.getBoundingClientRect(), r = fr.getBoundingClientRect(), s = 0.846 * r.width / MON.body, img = document.getElementById('monitor');
    var xR = r.left - pr.left + 0.923 * r.width, yB = r.top - pr.top + lift + 0.918 * r.height;   // (the lift is taken out: the monitor is lifted by the same amount as the deck)
     s = Math.max(s, xR / MON.right, yB / MON.bottom) + 0.002;   // never let the picture's top or left edge show (it would be a white line above the screen): in a tall window the monitor grows instead
    img.style.cssText = 'inset:auto;object-fit:fill;width:' + (MON.w * s).toFixed(1) + 'px;height:' + (MON.h * s).toFixed(1) + 'px;left:' + (xR - MON.right * s).toFixed(1) + 'px;top:' + (yB - MON.bottom * s).toFixed(1) + 'px';
  }
  addEventListener('resize', function () { if (monOn) monitor(); });
  setInterval(function () { pin.classList.toggle('listing', mode === 'list'); pin.classList.toggle('s1', mode === 'turnfwd' || mode === 'fx' || mode === 'side' || mode === 'field'); }, 50);

  // FIELD on: the music gets a room around it: a reverb tail mixed in and the dry sound pulled back a little (a synthetic impulse, no file)
  var wet, fieldOn = false;
  function field(on) {
    fieldOn = !!(on && gain); if (!ac || !gain) return;   // (from disk there is no Web Audio link, so no room and no pulled-back dry level either)
    if (!wet) {
      var len = Math.floor(ac.sampleRate * 2.2), ir = ac.createBuffer(2, len, ac.sampleRate);
      for (var c = 0; c < 2; c++) { var d = ir.getChannelData(c); for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
      var cvl = ac.createConvolver(); cvl.buffer = ir; wet = ac.createGain(); wet.gain.value = 0; gain.connect(cvl); cvl.connect(wet); wet.connect(ac.destination);
    }
    wet.gain.setTargetAtTime(on ? 1.1 : 0, ac.currentTime, 0.35);
  }
  requestAnimationFrame(player);

  // ---- sound. Browsers only let a page make sound after a click, tap or key press (scrolling doesn't count), so: the first such gesture
  //      unlocks the deck's sound effects and the music; without one, the music tries anyway and, if refused, the sound switch asks.
  var ac, an, fbuf, gain, master, hissG, runG, SB = {}, linked = false, unlocked = false, wantMusic = false, mutedByUser = false, fade = 1;
  var VOL = 0.3;   // the music stays quiet: it sits under the deck's own sounds
  function setVol() { var v = VOL * fade * (fieldOn ? 0.78 : 1); if (gain) gain.gain.value = v; else if (bgm) bgm.volume = v; if (master) master.gain.value = mutedByUser ? 0 : fade; }   // the sound key mutes the deck's own noises too (hiss, motor, clacks)
  // the deck's sounds, the same recordings and levels as in the app (sfx.js): key clicks 0.3, a quiet run loop under PLAY, tape hiss
  function sfxInit() {
    if (master || !ac) return;
    master = ac.createGain(); master.gain.value = fade; master.connect(ac.destination);
    var nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), ch = nb.getChannelData(0);
    for (var i = 0, b = 0; i < ch.length; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); ch[i] = b * 4 + (Math.random() * 2 - 1) * 0.15; }
    var ns = ac.createBufferSource(); ns.buffer = nb; ns.loop = true;
    var hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
    hissG = ac.createGain(); hissG.gain.value = 0; ns.connect(hp); hp.connect(hissG); hissG.connect(master); ns.start();
    var sc = document.createElement('script'); sc.src = '../assets/sfx.js';
    sc.onload = function () {
      Object.keys(window.SFX || {}).forEach(function (name) {
        var by = Uint8Array.from(atob(window.SFX[name]), function (c) { return c.charCodeAt(0); });
        ac.decodeAudioData(by.buffer).then(function (buf) {
          SB[name] = buf;
          if (name === 'run') { var s = ac.createBufferSource(); s.buffer = buf; s.loop = true; runG = ac.createGain(); runG.gain.value = 0; s.connect(runG); runG.connect(master); s.start(); if (running) mech(true); }
        });
      });
    };
    document.head.appendChild(sc);
  }
  function clack(name, vol) {
    var b = SB[name]; if (!b || !ac || !master) return;
    var s = ac.createBufferSource(), g = ac.createGain();
    s.buffer = b; s.playbackRate.value = 1 + (Math.random() - 0.5) * 0.02; g.gain.value = (vol || 1) * 0.3;
    s.connect(g); g.connect(master); s.start();
  }
  var running = false;
  function hissNow() { if (hissG) hissG.gain.setTargetAtTime(running ? 0.07 * 0.5 * 0.4 * nrMul : 0, ac.currentTime, 0.15); }
  function mech(on) { running = on; if (runG) runG.gain.setTargetAtTime(on ? 3 : 0, ac.currentTime, 0.4); hissNow(); }
  function unlock(e) {
    unlocked = true;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); sfxInit();
      // opened from disk (file://) the browser treats the music file as another origin and a Web Audio link would play silence: there the element plays directly (no ripple analysis, no FIELD room)
      if (bgm && !linked && location.protocol !== 'file:') { an = ac.createAnalyser(); an.fftSize = 512; fbuf = new Uint8Array(an.frequencyBinCount); var s = ac.createMediaElementSource(bgm); gain = ac.createGain(); s.connect(an); an.connect(gain); gain.connect(ac.destination); bgm.volume = 1; linked = true; setVol(); }
    } catch (e) {}
    // browsers refuse sound before a click: the first click, tap or key press anywhere starts the music if the show has reached PLAY
    if (bgm && wantMusic && !mutedByUser && bgm.paused && !(e && e.target && e.target.closest && e.target.closest('#snd'))) bgm.play().then(function () { label(true); }).catch(function () {});
  }
  ['pointerdown', 'keydown', 'touchend'].forEach(function (t) { addEventListener(t, unlock, { capture: true, passive: true }); });
  function label(on) { if (!snd) return; snd.setAttribute('aria-pressed', on); snd.lastElementChild.textContent = on ? snd.dataset.off : snd.dataset.on; snd.classList.remove('ask'); }
  function music() {
    if (!bgm) return;
    snd.classList.add('show'); wantMusic = true; setVol();
    bgm.play().then(function () { label(true); }).catch(function () { label(false); snd.classList.add('ask'); });
  }
  if (snd) snd.addEventListener('click', function () {
    unlock({ target: snd });   // (the button decides for itself below: unlock() must not start the music first)
    if (bgm.paused) { mutedByUser = false; wantMusic = true; setVol(); bgm.play().then(function () { label(true); }); } else { mutedByUser = true; bgm.pause(); label(false); setVol(); }
  });

  function frame() {
    var vh = innerHeight, top = stage.offsetTop, span = stage.offsetHeight - vh;
    var y = scrollY;
    if (y > 8) need(REST);   // (scrolling: the parts below are near)
    // leaving the white room: the music (and the deck's own hiss) fade out over half a screen of scrolling, and come back if you scroll up again
    fade = 1 - clamp((y - (top + span)) / (vh * 0.5), 0, 1); setVol();
    if (snd) snd.classList.toggle('away', fade < 1);
    if (flow) {   // the words scroll by themselves; the deck follows the section being read (the last one whose top has come into the lower part of the screen)
      var cur = null; beats.forEach(function (n) { if (n.getBoundingClientRect().top < vh * 0.72) cur = n; });
      lift = 0; pin.style.setProperty('--lift', '0px'); pin.style.setProperty('--e', '0');
      demo(cur ? cur.dataset.demo || '' : ''); pin.classList.toggle('showfx', !!cur && cur.hasAttribute('data-fx'));
      if (DI >= 0 && beats.indexOf(cur) >= DI - 1) need(REST.concat(DORDER));   // (the other decks: one section ahead)
    } else {
    // the first screen stays: scrolling lifts the deck and monitor until the deck's top is level with the name at the top (and lowers them again on the way back); the beats below change one after the other
    var sy = y - top, pr = pin.getBoundingClientRect(), r = fr.getBoundingClientRect(), e = clamp(sy / (vh * 0.45), 0, 1); e = e * e * (3 - 2 * e);
    var prev = lift, top0 = r.top - pr.top + prev + 0.083 * r.height, sc = 0.846 * r.width / MON.body;   // the deck body's top and the monitor's lower edge, as they are without the lift
    lift = Math.max(0, top0 - 36) * e;   // the deck's top comes level with the name at the top (the sound unit opens beside the deck, nothing needs room above it): the words below get the rest
    pin.style.setProperty('--lift', lift.toFixed(1) + 'px'); pin.style.setProperty('--e', e.toFixed(3));
    pin.style.setProperty('--zt', Math.min(vh - 210, r.top - pr.top + prev + 0.918 * r.height + (monOn ? 62 * sc : 10) - lift + 16).toFixed(0) + 'px');
    pin.classList.toggle('c0', sy < 8);
    var nb = beats.length, bi = sy < vh * 0.38 ? -1 : Math.min(nb - 1, Math.floor((sy - vh * 0.38) / (vh * 0.5)));
    beats.forEach(function (n, i) { n.classList.toggle('on', i === bi); });
    demo(bi >= 0 ? beats[bi].dataset.demo || '' : ''); pin.classList.toggle('showfx', bi >= 0 && beats[bi].hasAttribute('data-fx'));
    if (DI >= 0 && bi >= DI - 1) need(REST.concat(DORDER));   // (the other decks: one section ahead)
    if (dots) dots.forEach(function (d, i) { d.classList.toggle('on', i === bi + 1); });
    if (monOn) monitor();
    }
    if (bgm && wantMusic && !mutedByUser) {
      if (fade < 0.01 && !bgm.paused) bgm.pause();
      else if (fade >= 0.01 && bgm.paused) { bgm.play().then(function () { label(true); }).catch(function () {}); }
    }
  }
  // ---- the demo beats: a white ring glides over the deck picture to the control the list names (like the app's first-run tour); the tape beat also shows the album row coming up and sliding
  var hl = $('#hl'), albums = $('#albums'), shotT = [], demoName = '', dI = 0, dT = 0, dLis = [];
  function dShow() {   // the ring hides while the deck is not seen from the front (empty, tape going in, turned to its side)
    var ok = demoName && dLis.length && !pin.classList.contains('s1') && /^(loop|seated|tape|play|hold)$/.test(mode);   // (only while it faces front)
    hl.classList.toggle('on', !!ok); albums.classList.toggle('vis', !!ok && albums.classList.contains('on') && mode === 'tape' && tpos < 4);   // the row comes up once the tape is out
  }
  function dApply() {
    var li = dLis[dI]; if (!li) return;
    dLis.forEach(function (n, i) { n.classList.toggle('act', i === dI); });
    hl.style.left = li.dataset.x + '%'; hl.style.top = li.dataset.y + '%'; hl.style.width = li.dataset.w + '%'; hl.style.height = li.dataset.h + '%';
    hl.firstChild.textContent = li.firstChild.textContent;
    var a = li.dataset.act;
    if (demoName === 'tape') {
      albums.classList.toggle('on', a === 'up' || a === 'slide');
      shotT.forEach(clearTimeout); shotT = [];
      if (a === 'up') shot(1);
      else if (a === 'slide') [2, 1, 2].forEach(function (n, k) { shotT.push(setTimeout(function () { shot(n); }, 100 + 1000 * k)); });   // right, back left, right again
      if (a === 'up') clack('key', 0.5);
    }
    dShow();
  }
  function shot(at) {   // the cases cut from the app's own album row, laid out as the app does (CasePanel): the middle one whole and in front, the others smaller and lapped by it
    all('.row img', albums).forEach(function (m, i) {
      var u = i - at, a = Math.abs(u);
      m.style.transform = 'translate(-50%,-50%) translateX(' + (u * 78).toFixed(1) + '%) scale(' + Math.max(0.6, 1 - 0.2 * a) + ')';
      m.style.opacity = clamp(2 - a, 0, 1); m.style.zIndex = 10 - a;
    });
  }
  if (albums) shot(1);
  function dNext() { if (demoName === 'tape' && mode !== 'tape' && mode !== 'loop' && mode !== 'seated') return;   // wait for a deck seen from the front
    dI = (dI + 1) % dLis.length; dApply(); }
  function demo(name) {
    if (name === demoName) return;
    demoName = name; clearInterval(dT); shotT.forEach(clearTimeout); mark();
    albums.classList.remove('on'); hl.classList.remove('on'); dLis.forEach(function (n) { n.classList.remove('act'); });
    dLis = name ? all('.demo[data-demo="' + name + '"] li') : [];
    if (!name) return;
    dI = 0; dApply(); if (!reduce) dT = setInterval(dNext, 3200);
  }
  all('.demo li').forEach(function (li) { li.addEventListener('click', function () { var b = li.parentNode, i = all('li', b).indexOf(li); if (b.parentNode.dataset.demo !== demoName) return; dI = i; dApply(); clearInterval(dT); if (!reduce) dT = setInterval(dNext, 3200); }); });
  setInterval(dShow, 150);

  // pages: the first screen is page 0, each beat below is one more page. One wheel gesture, swipe or key press moves one page, so a flick cannot jump over a page; the dots show where you are
  var dotBox = document.createElement('div'); dotBox.className = 'dots'; dotBox.setAttribute('aria-hidden', 'true'); pin.appendChild(dotBox);
  var dots = [0].concat(beats.map(function (_, i) { return i + 1; })).map(function (i) { var d = document.createElement('button'); d.type = 'button'; d.tabIndex = -1; d.addEventListener('click', function () { goTo(i); }); dotBox.appendChild(d); return d; });
  function pages() { var vh = innerHeight, top = stage.offsetTop; return [top].concat(beats.map(function (_, i) { return top + vh * (0.63 + 0.5 * i); })); }
  // Paging: every input (wheel, swipe, key, dot) moves exactly one page. A trackpad gesture is one push and then its long tail (inertia), which only sinks: one gesture, one page.
  // The next page needs a new push, from 0.4 s after the last: the wheel rising to more than twice where the last gesture's tail had sunk (noise and short stops in a tail never do that).
  // (Checked against 5000 made-up gestures each: single ones with noise, stalls up to 0.6 s and whole-pixel steps move one page; two pushes 0.45 to 1.3 s apart move two.)
  var anim = false, animTo = 0, animStart = 0, animEnd = 0;
  function moving() { var now = performance.now(); if (anim && now > animStart + 700 && (now > animEnd || Math.abs(scrollY - animTo) < 2)) anim = false; return anim; }   // at least 700 ms per page, 1.1 s at most
  function goTo(i) { animTo = pages()[i]; anim = true; animStart = performance.now(); animEnd = animStart + 1100; scrollTo({ top: animTo, behavior: 'smooth' }); }
  function step(dir) {
    if (moving() && performance.now() < animStart + 400) return false;   // (from 0.4 s on, a new push may go on while the page is still arriving: counted from where it is going)
    var p = pages(), y = anim ? animTo : scrollY, i;
    if (dir > 0) { for (i = 0; i < p.length; i++) if (p[i] > y + 2) { goTo(i); return true; } }
    else { for (i = p.length - 1; i >= 0; i--) if (p[i] < y - 2) { goTo(i); return true; } }
    return false;
  }
  function paged(dir) {   // does this move belong to the paging? (not past the last page going down, not above the first going up)
    var p = pages(), y = scrollY, last = p[p.length - 1];
    return !reduce && !flow && y <= last + 2 && (dir > 0 ? y < last - 2 : y > p[0] + 2);
  }
  function inList(t, dy) {   // is this move for the list of questions (it still has room that way)?
    var b = t && t.closest && t.closest('.faqbox'); return !!b && (dy > 0 ? b.scrollTop + b.clientHeight < b.scrollHeight - 1 : b.scrollTop > 0);
  }
  var wLast = 0, wPeak = 0, wMax = 0, wFloor = 0, rising = false, ty = null, tdone = false;   // wPeak: strongest push since a rest; wMax / wFloor: the last moving gesture's top and where its tail has sunk to
  addEventListener('wheel', function (e) {
    if (reduce || flow || e.ctrlKey || !e.deltaY) return;
    if (inList(e.target, e.deltaY)) { wLast = animStart = performance.now(); return; }   // the questions scroll by themselves; the tail of that scroll does not turn the page
    var now = performance.now(), abs = Math.abs(e.deltaY), dir = e.deltaY > 0 ? 1 : -1, gap = now - wLast; wLast = now;
    var near = scrollY <= pages()[beats.length] + 2;
    if (gap > 400) wPeak = 0;   // after a rest a gentle push counts again
    var fresh = abs > 2 * wFloor;
    wPeak = Math.max(wPeak, abs);
    if (abs > wMax) wMax = abs; else if (abs < 0.7 * wMax) rising = false;   // the gesture that moved the page rises until it has clearly fallen off (noise on the way up is no fall)
    wFloor = rising ? Math.max(wFloor, abs) : Math.min(wFloor, abs);
    if (now < animStart + 400 || !fresh || abs < Math.max(4, 0.3 * wPeak)) { if (near) e.preventDefault(); return; }   // a page just left, or the tail of the gesture that moved it
    if (!paged(dir)) return;
    e.preventDefault(); if (step(dir)) { wMax = wFloor = abs; rising = true; }
  }, { passive: false });
  addEventListener('touchstart', function (e) { ty = e.touches[0].clientY; tdone = false; }, { passive: true });
  addEventListener('touchmove', function (e) {
    if (ty == null || reduce) return;
    var dy = ty - e.touches[0].clientY, dir = dy > 0 ? 1 : -1;
    if (inList(e.target, dy)) { tdone = true; return; }
    if (!paged(dir)) return;
    e.preventDefault(); if (!tdone && Math.abs(dy) > 20) { tdone = true; step(dir); }
  }, { passive: false });
  addEventListener('keydown', function (e) {
    var k = e.key, dir = (k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !e.shiftKey)) ? 1 : (k === 'ArrowUp' || k === 'PageUp' || (k === ' ' && e.shiftKey)) ? -1 : 0;
    if (!dir || e.target.closest && e.target.closest('button, a, input, select, textarea, summary, .faqbox')) return;
    if (paged(dir)) { e.preventDefault(); step(dir); }
  });
  var queued = false;
  function onScroll() { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; frame(); }); }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', function () { lastKey = ''; onScroll(); });
  flowQ.addEventListener('change', function () { flow = flowQ.matches; document.documentElement.classList.toggle('flow', flow); pin.classList.remove('showfx'); beats.forEach(function (n) { n.classList.remove('on'); }); lastKey = ''; onScroll(); });
  document.body.classList.add('chrome');   // the language switch and the counter are there from the start: the first screen has no words of its own
  frame();

  // ---- ripples under the deck: rings spread over the "floor" with the bass (a steady pulse stands in when the music can't be analysed) ----
  if (cv && !reduce) {
    var g = cv.getContext('2d'), rings = [], lastSpawn = 0, avg = 0.2, dpr = 1;
    var size = function () { dpr = Math.min(2, devicePixelRatio || 1); cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; };
    addEventListener('resize', size); size();
    var ripple = function (ts) {
      requestAnimationFrame(ripple);
      if (phase < 2) return;
      var r = fr.getBoundingClientRect(), c = cv.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;
      var heard = an && ac && ac.state === 'running' && bgm && !bgm.paused, lvl;
      if (heard) { an.getByteFrequencyData(fbuf); var s = 0; for (var i = 1; i < 8; i++) s += fbuf[i]; lvl = s / 7 / 255; }
      else lvl = 0.22 + 0.18 * Math.max(0, Math.sin(ts / 1000 * 3.4));
      var hit = heard ? lvl > avg * 1.14 && lvl > 0.3 : lvl > 0.38;
      avg += (lvl - avg) * 0.05;
      if (hit && ts - lastSpawn > (heard ? 280 : 560)) { lastSpawn = ts; rings.push({ t: ts, a: Math.min(1, lvl * 1.4) }); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, c.width, c.height);
      var k = clamp((r.left + r.width / 2 - (c.left + c.width / 2)) / (0.26 * r.width), 0, 1);   // how far the frame has slid for the side view: the rings follow the deck, which sits left of its picture's middle
      var cx = r.left - c.left + r.width / 2 - 0.263 * r.width * k, cy = r.top - c.top + r.height * 0.945, base = r.width * 0.5;
      rings = rings.filter(function (q) { return ts - q.t < 3200; });
      rings.forEach(function (q) {
        var age = (ts - q.t) / 3200, rx = base * (0.62 + age * 1.55), al = Math.pow(1 - age, 2) * (0.12 + 0.22 * q.a);
        g.lineWidth = 1.6 * (1 - age) + 0.6; g.strokeStyle = 'rgba(70,45,25,' + al.toFixed(3) + ')';
        g.beginPath(); g.ellipse(cx, cy, rx, rx * 0.17, 0, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(217,115,31,' + (al * 0.55).toFixed(3) + ')';
        g.beginPath(); g.ellipse(cx, cy, rx * 0.94, rx * 0.94 * 0.17, 0, 0, Math.PI * 2); g.stroke();
      });
    };
    requestAnimationFrame(ripple);
  }

  // for those without a mail app set up: the address goes to the clipboard
  all('.copymail').forEach(function (b) {
    var name = b.textContent;
    b.addEventListener('click', function () {
      if (!navigator.clipboard) return;   // the address stands beside the button and can be selected by hand
      navigator.clipboard.writeText(b.dataset.mail).then(function () { b.textContent = b.dataset.done; setTimeout(function () { b.textContent = name; }, 2000); }, function () {});
    });
  });

  // ---- fade-ins ----
  var rv = all('.rv');
  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { threshold: 0.12 });
    rv.forEach(function (n) { io.observe(n); });
  } else rv.forEach(function (n) { n.classList.add('in'); });

  // ---- knobs and LEDs on the plates (positions measured on the 640-px plate art) ----
  function knobs(host, list, w, h) {
    return list.map(function (it) {
      var k = document.createElement('i'); k.className = 'k';
      k.style.left = (it.x / w * 100) + '%'; k.style.top = (it.y / h * 100) + '%'; host.appendChild(k);
      var l = null;
      if (it.led != null) { l = document.createElement('i'); l.className = 'l'; l.style.left = (it.led / w * 100) + '%'; l.style.top = (it.y / h * 100) + '%'; host.appendChild(l); }
      return { k: k, l: l, it: it, w: w, h: h };
    });
  }
  var eq = [], fd = [];
  var XS = [84, 137, 189, 242, 294, 346, 398, 450, 503, 555];
  var eqHost = $('#eq'), fdHost = $('#fd');
  if (eqHost) eq = knobs(eqHost, XS.map(function (x) { return { x: x, y: 428, a: 40 + Math.random() * 60, ph: Math.random() * 6, sp: .5 + Math.random() * .6 }; }), 640, 620);
  if (fdHost) fd = knobs(fdHost, [156, 212, 268, 324, 439, 495, 551, 607].map(function (y, i) { return { x: 272, y: y, led: 228, ph: i * 1.3, sp: .35 + (i % 3) * .12, on: i % 3 !== 1 }; }), 640, 664);
  var faders = all('.fader');
  var live = false;
  [eqHost, fdHost, $('.patch')].forEach(function (n) {
    if (!n || !('IntersectionObserver' in window)) return;
    new IntersectionObserver(function (es) { es.forEach(function (e) { n._v = e.isIntersecting; }); }).observe(n);
  });
  function animKnobs(ms) {
    var t = ms / 1000;
    if (eqHost && eqHost._v) eq.forEach(function (o) { o.k.style.top = ((428 + Math.sin(t * o.it.sp + o.it.ph) * o.it.a) / o.h * 100) + '%'; });
    if (fdHost && fdHost._v) fd.forEach(function (o) {
      var v = (Math.sin(t * o.it.sp + o.it.ph) + 1) / 2;            // 0…1 along the 272–594 track
      o.k.style.left = ((286 + v * 292) / o.w * 100) + '%';
      o.l.style.opacity = v > .18 ? 1 : .25;
    });
    var patch = $('.patch');
    if (patch && patch._v) faders.forEach(function (f) {
      var a = parseFloat(f.dataset.a), v = (Math.sin(t * a + a * 5) + 1) / 2, k = f.firstElementChild;
      k.style.left = (8 + v * 84) + '%';
    });
    requestAnimationFrame(animKnobs);
  }
  if (!reduce) requestAnimationFrame(animKnobs);
  else { fd.forEach(function (o) { o.k.style.left = ((286 + (o.it.on ? .7 : .1) * 292) / o.w * 100) + '%'; }); }
})();
