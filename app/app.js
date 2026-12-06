(function () {
  'use strict';

  var VERSION = '0.1.0';

  // ------------------------------------------------------------------
  // Settings
  // ------------------------------------------------------------------
  var INPUTS = [1, 2, 3, 4];          // HDMI ports
  var MIN_SCALE = 0.30;
  var MAX_SCALE = 1.00;
  var SCALE_STEP = 0.05;
  var DEFAULT_SCALE = 0.60;

  var HUD_MS = 2500;                  // how long the info box stays on screen
  var SWITCH_DELAY_MS = 700;          // wait for key presses to stop before switching input
  var REVEAL_FALLBACK_MS = 2000;      // show the picture even if no 'loadeddata' arrives
  var LONG_PRESS_MS = 1500;           // OK held this long opens diagnostics

  // OLED care: every SHIFT_EVERY_MS the picture moves up to SHIFT_PX pixels
  // around a small orbit, so the window edge is not always on the same pixels.
  var SHIFT_PX = 8;
  var SHIFT_EVERY_MS = 2 * 60 * 1000;
  var ORBIT = [[0, 0], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13 };

  // ------------------------------------------------------------------
  // Storage (localStorage can be missing or throw on some setups)
  // ------------------------------------------------------------------
  function load(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, String(val)); } catch (e) {}
  }

  // ------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------
  var input = parseInt(load('input'), 10);
  if (INPUTS.indexOf(input) < 0) input = 2;

  function scaleFor(n) {
    var s = parseFloat(load('scale_hdmi' + n));
    return (s >= MIN_SCALE && s <= MAX_SCALE) ? s : DEFAULT_SCALE;
  }
  var scale = scaleFor(input);

  var stage = document.getElementById('stage');
  var hud = document.getElementById('hud');
  var diagEl = document.getElementById('diag');

  var video = null;
  var status = '';
  var evLog = [];
  var orbitIdx = 0;

  // Per-port info reported by the TV, e.g.
  // {2: {connected: true, plugIn: true, signal: true, label: 'HDMI 2'}}.
  // null until the TV answers; then only present ports are cycled.
  var ports = null;
  var portsText = 'eim: not loaded';

  var ssStatus = 'screensaver: not registered';

  // ------------------------------------------------------------------
  // Luna service calls (undocumented platform services, see README)
  // ------------------------------------------------------------------
  var bridges = [];  // keep references so the bridges are not garbage-collected

  function luna(uri, params, cb) {
    if (typeof PalmServiceBridge === 'undefined') return null;
    var b = new PalmServiceBridge();
    b.onservicecallback = function (msg) {
      var res;
      try { res = JSON.parse(msg); } catch (e) { res = { returnValue: false, errorText: String(msg) }; }
      if (cb) cb(res);
    };
    b.call(uri, JSON.stringify(params));
    return b;
  }

  // ------------------------------------------------------------------
  // Size and pixel shift
  // ------------------------------------------------------------------
  function apply() {
    // Never push the picture past the screen edge: at 100% there is no room,
    // so no shift (moving it off-screen makes the TV re-create the video
    // layer, which shows as a short black flash).
    var roomX = (1 - scale) * window.innerWidth / 2;
    var roomY = (1 - scale) * window.innerHeight / 2;
    var px = Math.max(0, Math.min(SHIFT_PX, Math.floor(roomX), Math.floor(roomY)));
    var dx = ORBIT[orbitIdx][0] * px;
    var dy = ORBIT[orbitIdx][1] * px;
    stage.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ')';
  }

  function changeScale(delta) {
    var s = Math.round((scale + delta) * 100) / 100;
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
    save('scale_hdmi' + input, scale);
    apply();
    showHud();
  }

  setInterval(function () {
    orbitIdx = (orbitIdx + 1) % ORBIT.length;
    if (scale < 1) apply();
  }, SHIFT_EVERY_MS);

  // ------------------------------------------------------------------
  // HUD (short info box, top left)
  // ------------------------------------------------------------------
  var hudTimer = null;

  function inputName(n) {
    var label = ports && ports[n] && ports[n].label;
    return (label && label !== 'HDMI ' + n) ? ('HDMI ' + n + ' - ' + label) : ('HDMI ' + n);
  }

  function hudText() {
    return inputName(input) + '   ' + Math.round(scale * 100) + '%\n' + status + '\n';
  }

  function renderHud() {
    hud.textContent = hudText();
    hud.appendChild(document.createTextNode('←→ input   '));
    // the TV font draws a wide gap between the up/down arrows, see .updown in style.css
    var ud = document.createElement('span');
    ud.className = 'updown';
    ud.textContent = '↑↓';
    hud.appendChild(ud);
    hud.appendChild(document.createTextNode(' size'));
  }

  function showHud(keep) {
    renderHud();
    hud.style.opacity = '1';
    clearTimeout(hudTimer);
    if (!keep) hudTimer = setTimeout(function () { hud.style.opacity = '0'; }, HUD_MS);
  }

  // ------------------------------------------------------------------
  // HDMI source
  // ------------------------------------------------------------------
  // Only one external input can be shown at a time, so the old <video>
  // is released before a new one is created.
  var attachTimer = null;
  var revealTimer = null;

  function reveal() {
    clearTimeout(revealTimer);
    stage.className = '';
  }

  function releaseVideo() {
    if (!video) return;
    try {
      video.pause();
      var old = video.querySelector('source');
      if (old) video.removeChild(old);
      video.load();
    } catch (e) {}
    stage.removeChild(video);
    video = null;
  }

  function attach() {
    releaseVideo();
    var n = input;
    var t0 = Date.now();
    evLog = [];
    status = 'waiting for signal...';

    var v = document.createElement('video');
    v.autoplay = true;
    var src = document.createElement('source');
    src.type = 'service/webos-external';
    src.src = 'ext://hdmi:' + n;
    v.appendChild(src);

    ['loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'playing', 'waiting',
     'stalled', 'suspend', 'emptied', 'abort', 'error'].forEach(function (name) {
      v.addEventListener(name, function () {
        if (v !== video) return;
        evLog.push(name + '@' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
        if (diagOpen) renderDiag();
      }, true);
    });
    v.addEventListener('loadeddata', function () {
      if (v !== video) return;
      status = 'OK';
      reveal();
      showHud();
    });
    v.addEventListener('error', function () {
      if (v !== video) return;
      status = 'ERROR' + (v.error ? ' code ' + v.error.code : '');
      reveal();
      showHud(true);
    }, true);
    src.addEventListener('error', function () {
      if (v !== video) return;
      status = 'source ERROR';
      reveal();
      showHud(true);
    });

    stage.appendChild(v);
    video = v;
  }

  function isPresent(n) {
    var p = ports && ports[n];
    return !!(p && (p.connected || p.plugIn || p.signal));
  }

  function availableInputs() {
    if (!ports) return INPUTS.slice();
    var list = INPUTS.filter(function (n) { return n === input || isPresent(n); });
    return list.length ? list : INPUTS.slice();
  }

  function switchInput(dir) {
    var list = availableInputs();
    if (list.length < 2) {
      status = 'no other connected HDMI';
      showHud();
      return;
    }
    var i = list.indexOf(input);
    input = list[(i + dir + list.length) % list.length];
    save('input', input);
    scale = scaleFor(input);

    // Black screen while switching; the new size is applied with the new input.
    stage.className = 'switching';
    clearTimeout(revealTimer);
    status = 'switching...';
    showHud();

    clearTimeout(attachTimer);
    attachTimer = setTimeout(function () {
      attach();
      apply();
      showHud();
      revealTimer = setTimeout(reveal, REVEAL_FALLBACK_MS);
    }, SWITCH_DELAY_MS);
  }

  // ------------------------------------------------------------------
  // Which HDMI ports are connected (com.webos.service.eim/getAllInputStatus)
  // ------------------------------------------------------------------
  function findDeviceList(res) {
    if (res.devices && res.devices.length !== undefined) return res.devices;
    for (var k in res) {
      if (res[k] && typeof res[k] === 'object' && res[k].length !== undefined) return res[k];
    }
    return null;
  }

  function describeDevice(d) {
    var parts = [];
    for (var k in d) {
      if (!d.hasOwnProperty(k) || k === 'id' || /icon|image|url/i.test(k)) continue;
      var v = d[k];
      if (v === null || typeof v === 'boolean' || typeof v === 'number') parts.push(k + '=' + v);
      else if (typeof v === 'string' && v.length <= 24) parts.push(k + '=' + v);
    }
    var subs = d.subList || [];
    var cec = subs.map(function (s) { return s.deviceName || s.label || s.name || s.id || '?'; });
    return (d.id || '?') + ': ' + parts.join(' ') + (cec.length ? '\n   CEC: ' + cec.join(', ') : '');
  }

  function watchPorts() {
    var b = luna('luna://com.webos.service.eim/getAllInputStatus', { subscribe: true }, function (res) {
      if (res.returnValue === false) {
        portsText = 'eim: REFUSED ' + (res.errorCode || '') + ' ' + (res.errorText || '');
        if (diagOpen) renderDiag();
        return;
      }
      var list = findDeviceList(res);
      if (!list) {
        portsText = 'eim raw: ' + JSON.stringify(res).slice(0, 900);
        if (diagOpen) renderDiag();
        return;
      }
      var map = {};
      var lines = [];
      list.forEach(function (d) {
        var id = String(d.id || '');
        if (!/hdmi/i.test(id)) return;
        var m = /HDMI_?(\d)/i.exec(id);
        var n = d.port || (m ? parseInt(m[1], 10) : 0);
        if (INPUTS.indexOf(n) < 0) return;
        map[n] = {
          connected: !!d.connected,
          plugIn: !!d.hdmiPlugIn,
          signal: !!d.hdmiSignalExist,
          label: d.label || ''
        };
        lines.push(describeDevice(d));
      });
      if (Object.keys(map).length) ports = map;
      portsText = lines.length ? lines.join('\n') : ('eim raw: ' + JSON.stringify(res).slice(0, 900));
      if (diagOpen) renderDiag();
    });
    if (b) bridges.push(b);
    else portsText = 'eim: no PalmServiceBridge';
  }

  // ------------------------------------------------------------------
  // Screensaver veto (com.webos.service.tvpower)
  // ------------------------------------------------------------------
  // The TV asks before starting its screensaver; while the app is in front
  // we answer ack:false. In the background we let it start.
  function keepAwake() {
    var client = 'hdmiscaler.' + Date.now();  // fresh name: re-registering a name fails
    var blocked = 0;
    var b = luna('luna://com.webos.service.tvpower/power/registerScreenSaverRequest',
      { subscribe: true, clientName: client },
      function (res) {
        if (res.returnValue === false) {
          ssStatus = 'screensaver: REFUSED ' + (res.errorCode || '') + ' ' + (res.errorText || '');
          return;
        }
        if (res.timestamp === undefined) {
          ssStatus = 'screensaver: registered';
          return;
        }
        var ack = !!document.hidden;
        var r = luna('luna://com.webos.service.tvpower/power/responseScreenSaverRequest',
          { clientName: client, ack: ack, timestamp: res.timestamp });
        if (r) { bridges.push(r); if (bridges.length > 20) bridges.splice(2, 1); }
        if (!ack) ssStatus = 'screensaver: blocked x' + (++blocked);
        if (diagOpen) renderDiag();
      });
    if (b) bridges.push(b);
    else ssStatus = 'screensaver: no PalmServiceBridge';
  }

  // ------------------------------------------------------------------
  // Diagnostics panel (hold OK)
  // ------------------------------------------------------------------
  var diagOpen = false;

  function renderDiag() {
    var cycle = ports ? availableInputs().map(function (n) { return 'HDMI ' + n; }).join(', ')
                      : 'all (no data from TV)';
    diagEl.textContent =
      'HDMI Scaler ' + VERSION + '   ' + navigator.userAgent.slice(0, 80) + '\n' +
      'current: ' + inputName(input) + '   ' + Math.round(scale * 100) + '%   ' + status + '\n' +
      'left/right cycles: ' + cycle + '\n' +
      ssStatus + '\n' +
      'video events: ' + (evLog.join(' ') || '-') + '\n\n' +
      portsText + '\n\n' +
      '(press OK to close)';
  }

  function openDiag() {
    diagOpen = true;
    renderDiag();
    diagEl.style.display = 'block';
  }

  function closeDiag() {
    diagOpen = false;
    diagEl.style.display = 'none';
  }

  // ------------------------------------------------------------------
  // Remote
  // ------------------------------------------------------------------
  // OK: short press = info box, hold = diagnostics, any press while the
  // diagnostics panel is open = close it.
  // Robust against two things seen on real TVs:
  //  - a missing keyup (otherwise OK would stay "held" forever),
  //  - the Magic Remote pointer: while the on-screen cursor is visible, OK
  //    arrives as a mouse click instead of a key event.
  var okTimer = null;
  var okDown = false;
  var okLong = false;
  var okConsumed = false;
  var okLastDown = 0;
  var OK_REPEAT_GAP_MS = 800;  // longer gap between keydowns = a new press

  function okPress() {
    clearTimeout(okTimer);
    okDown = true;
    okLong = false;
    okConsumed = false;
    if (diagOpen) {              // close on press, don't wait for keyup
      closeDiag();
      okConsumed = true;
      return;
    }
    okTimer = setTimeout(function () { okLong = true; openDiag(); }, LONG_PRESS_MS);
  }

  function okRelease() {
    clearTimeout(okTimer);
    var wasDown = okDown;
    okDown = false;
    if (!wasDown || okLong || okConsumed) return;
    showHud();
  }

  document.addEventListener('keydown', function (e) {
    switch (e.keyCode) {
      case KEY.UP:    changeScale(SCALE_STEP); break;
      case KEY.DOWN:  changeScale(-SCALE_STEP); break;
      case KEY.LEFT:  switchInput(-1); break;
      case KEY.RIGHT: switchInput(1); break;
      case KEY.OK:
        var now = Date.now();
        var isRepeat = okDown && (now - okLastDown) < OK_REPEAT_GAP_MS;
        okLastDown = now;
        if (!isRepeat) okPress();
        break;
    }
  });

  document.addEventListener('keyup', function (e) {
    if (e.keyCode === KEY.OK) okRelease();
  });

  // Pointer mode: a click acts like a short OK (no long press here).
  document.addEventListener('click', function () {
    clearTimeout(okTimer);
    okDown = false;
    if (diagOpen) closeDiag();
    else showHud();
  });

  // ------------------------------------------------------------------
  // Start
  // ------------------------------------------------------------------
  keepAwake();
  watchPorts();
  attach();
  apply();
  showHud(true);
})();
