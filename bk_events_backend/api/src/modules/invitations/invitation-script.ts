/**
 * Browser code of the public invitation page. One canvas draws the card and the film, so the image, the video and
 * what guests see are always the same. Everything runs in the visitor's browser (canvas + MediaRecorder + Web Audio):
 * no paid service, no uploads, no external files. Text comes from `window.INVITE` and is only ever drawn, never
 * inserted as HTML. Avoid backticks and dollar-brace in here: this is a template string.
 */
export const INVITATION_SCRIPT = String.raw`
(function () {
  'use strict';
  var D = window.INVITE, W = 1080, H = 1920, LENGTH = 9000;
  var THEMES = {
    marigold: { bg: ['#7a1f2b', '#b5402f'], ink: '#fff4df', gold: '#f4b942', petals: ['#f4b942', '#f08a24', '#ffd98a'], arch: true },
    peacock: { bg: ['#07504c', '#0e7f78'], ink: '#f2fbf9', gold: '#f0b85f', petals: ['#7fd6cb', '#f0b85f', '#c9f2ec'], arch: true },
    rose: { bg: ['#f8e3e1', '#f3c9c9'], ink: '#5c2333', gold: '#b7657b', petals: ['#e79aa8', '#f6bcc4', '#ffffff'], arch: false },
    midnight: { bg: ['#0c1230', '#27306b'], ink: '#f4f2ff', gold: '#e8c877', petals: ['#e8c877', '#ffffff', '#9fb0ff'], arch: false }
  };
  var T = THEMES[D.template] || THEMES.marigold;
  var canvas = document.getElementById('c'), x = canvas.getContext('2d');
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  canvas.width = W; canvas.height = H;

  // Same seed every time, so the saved video matches the preview.
  var seed = 7;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  var bits = [];
  for (var i = 0; i < 46; i++) bits.push({ x: rnd() * W, y: rnd() * H, s: 10 + rnd() * 20, v: 1 + Math.floor(rnd() * 2), a: rnd() * 6.28, c: Math.floor(rnd() * 3), w: 20 + rnd() * 50 });

  function ease(t) { t = Math.max(0, Math.min(1, t)); return 1 - Math.pow(1 - t, 3); }
  function part(ms, from, len) { return ease((ms - from) / len); }

  function background(ms) {
    var g = x.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, T.bg[0]); g.addColorStop(1, T.bg[1]);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    for (var i = 0; i < bits.length; i++) {
      var b = bits[i], p = ms / LENGTH;
      // Whole turns per loop, so the film has no jump at the end.
      var y = D.template === 'midnight' ? b.y : (b.y + p * H * b.v) % (H + 80) - 40;
      var px = b.x + Math.sin(p * 6.283 * b.v + b.a) * b.w;
      x.save(); x.translate(px, y);
      x.fillStyle = T.petals[b.c];
      if (D.template === 'midnight') {
        x.globalAlpha = 0.35 + 0.5 * Math.abs(Math.sin(p * 6.283 * b.v + b.a));
        star(b.s * 0.5);
      } else {
        // Fainter behind the words, so they stay easy to read.
        x.globalAlpha = px > 230 && px < 850 && y > 400 && y < 1500 ? 0.22 : 0.55; x.rotate(b.a + p * 6.283 * b.v);
        x.beginPath(); x.ellipse(0, 0, b.s * 0.5, b.s, 0, 0, 6.283); x.fill();
      }
      x.restore();
    }
  }
  function star(r) {
    x.beginPath();
    for (var i = 0; i < 8; i++) { var q = i % 2 ? r * 0.35 : r; x.lineTo(Math.cos(i * 0.7854) * q, Math.sin(i * 0.7854) * q); }
    x.closePath(); x.fill();
  }
  function frame(ms) {
    var p = part(ms, 0, 1800);
    x.strokeStyle = T.gold; x.lineCap = 'round';
    if (T.arch) {
      for (var i = 0; i < 4; i++) {
        x.globalAlpha = 0.9 - i * 0.2; x.lineWidth = i ? 3 : 7;
        var r = 410 + i * 34;
        x.beginPath(); x.arc(W / 2, 640, r, Math.PI * 1.5 - Math.PI / 2 * p, Math.PI * 1.5 + Math.PI / 2 * p); x.stroke();
        if (p > 0.98) { x.beginPath(); x.moveTo(W / 2 - r, 640); x.lineTo(W / 2 - r, 640 + 900 * part(ms, 1500, 900)); x.moveTo(W / 2 + r, 640); x.lineTo(W / 2 + r, 640 + 900 * part(ms, 1500, 900)); x.stroke(); }
      }
    } else {
      x.lineWidth = 5; x.globalAlpha = p;
      x.strokeRect(70, 70, W - 140, H - 140);
      x.lineWidth = 2; x.strokeRect(94, 94, W - 188, H - 188);
    }
    x.globalAlpha = 1;
  }
  function lines(text, font, width) {
    x.font = font;
    var out = [];
    String(text).split('\n').forEach(function (para) {
      var row = '';
      para.split(/\s+/).forEach(function (w) {
        var next = row ? row + ' ' + w : w;
        if (x.measureText(next).width > width && row) { out.push(row); row = w; } else row = next;
      });
      out.push(row);
    });
    return out;
  }
  var SERIF = 'Georgia, "Noto Serif", "Noto Serif Malayalam", "Times New Roman", serif';
  var SANS = '"Segoe UI", Roboto, "Noto Sans Malayalam", system-ui, sans-serif';

  /** Text block centred on y; the size drops until it fits. Returns its height. */
  function block(text, y, size, opts, ms) {
    if (!text) return 0;
    var face = opts.sans ? SANS : SERIF, ls, s = size;
    do { ls = lines(text, (opts.weight || 400) + ' ' + s + 'px ' + face, opts.width || 700); s -= 4; } while (s > 26 && (ls.length > (opts.max || 3) || widest(ls) > (opts.width || 700)));
    s += 4;
    var p = still ? 1 : part(ms, opts.at, 1100), lh = s * 1.28;
    x.save(); x.globalAlpha = p; x.fillStyle = opts.gold ? T.gold : T.ink; x.textAlign = 'center'; x.textBaseline = 'top';
    ls.forEach(function (l, i) { x.fillText(l, W / 2, y + i * lh + (1 - p) * 46); });
    x.restore();
    return ls.length * lh;
  }
  function widest(ls) { return ls.reduce(function (m, l) { return Math.max(m, x.measureText(l).width); }, 0); }

  function draw(ms, petals) {
    x.clearRect(0, 0, W, H);
    background(petals === undefined ? ms : petals); frame(ms);
    var y = 430;
    y += block(D.intro, y, 40, { at: 600, sans: true, max: 2 }, ms) + 30;
    y += block(D.title, y, 112, { at: 1100, weight: 700, max: 3, gold: true }, ms) + 34;
    y += block(D.hosts, y, 44, { at: 1900, max: 3 }, ms) + 44;
    y += block(D.message, y, 38, { at: 2500, sans: true, max: 6, width: 680 }, ms) + 50;
    var p = still ? 1 : part(ms, 3100, 900);
    x.save(); x.globalAlpha = p; x.strokeStyle = T.gold; x.lineWidth = 3; x.beginPath(); x.moveTo(W / 2 - 150 * p, y); x.lineTo(W / 2 + 150 * p, y); x.stroke(); x.restore();
    y += 46;
    y += block(D.date, y, 60, { at: 3300, weight: 700, max: 2 }, ms) + 12;
    y += block(D.time, y, 42, { at: 3600, sans: true, max: 1 }, ms) + 34;
    block(D.venue, y, 42, { at: 4000, max: 4 }, ms);
  }

  var t0 = performance.now(), recording = false;
  function loop(now) {
    var ms = now - t0;
    // After the opening the text stays and only the petals keep moving.
    if (!recording) { if (still) draw(LENGTH, 0); else draw(Math.min(ms, LENGTH), ms % LENGTH); }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  var note = document.getElementById('note');
  function save(blob, ext) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (String(D.title).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'invitation') + '.' + ext;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }

  document.getElementById('image').onclick = function () {
    recording = true; draw(LENGTH);
    canvas.toBlob(function (b) { recording = false; save(b, 'png'); note.textContent = 'Card saved to your downloads.'; }, 'image/png');
  };

  /** A soft original bell pattern, made on the spot: no licensed music. */
  function music(ctx, out) {
    var scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5], order = [0, 2, 3, 4, 3, 2, 5, 4, 3, 2, 1, 2, 3, 4, 5, 3, 2, 0], start = ctx.currentTime + 0.1;
    order.forEach(function (n, i) {
      var o = ctx.createOscillator(), g = ctx.createGain(), at = start + i * 0.48;
      o.type = 'sine'; o.frequency.value = scale[n];
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.16, at + 0.02); g.gain.exponentialRampToValueAtTime(0.001, at + 1.4);
      o.connect(g); g.connect(out); o.start(at); o.stop(at + 1.5);
    });
  }

  var video = document.getElementById('video');
  if (!window.MediaRecorder || !canvas.captureStream) {
    video.disabled = true; note.textContent = 'This browser cannot make videos. Open this page in Chrome to save one.';
  }
  video.onclick = function () {
    var types = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    var type = types.filter(function (m) { return MediaRecorder.isTypeSupported(m); })[0];
    var stream = canvas.captureStream(30), audio = null;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      audio = new AC();
      var dest = audio.createMediaStreamDestination();
      music(audio, dest);
      dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
    } catch (e) { audio = null; }
    var rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 6000000 } : {}), chunks = [];
    rec.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
    rec.onstop = function () {
      recording = false; video.disabled = false; t0 = performance.now() - LENGTH;
      if (audio) audio.close();
      var mp4 = (rec.mimeType || '').indexOf('mp4') >= 0;
      save(new Blob(chunks, { type: mp4 ? 'video/mp4' : 'video/webm' }), mp4 ? 'mp4' : 'webm');
      note.textContent = 'Video saved to your downloads. Share it on WhatsApp.';
    };
    recording = true; video.disabled = true; rec.start();
    var begin = performance.now();
    (function step(now) {
      var ms = now - begin;
      draw(Math.max(0, Math.min(ms, LENGTH - 1)));
      note.textContent = 'Making your video: ' + Math.min(100, Math.round(ms / LENGTH * 100)) + '%. Keep this page open.';
      if (ms < LENGTH) requestAnimationFrame(step); else rec.stop();
    })(begin);
  };

  var share = document.getElementById('share');
  share.onclick = function () {
    var url = location.href, text = D.title + '\n' + D.date + '\n' + url;
    if (navigator.share) navigator.share({ title: D.title, text: D.title, url: url }).catch(function () {});
    else window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
  };
})();
`;
