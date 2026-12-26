(() => {
  const canvas = document.getElementById('murasa');
  const ctx = canvas.getContext('2d');
  const bubbleEl = document.getElementById('bubble');
  const bubbleSourceEl = document.getElementById('bubbleSource');
  const bubbleTitleEl = document.getElementById('bubbleTitle');
  const bubbleDetailEl = document.getElementById('bubbleDetail');

  // Active rig coordinates (540x705 = 1440x1880 scaled by 0.375)
  const ACT_W = 540, ACT_H = 705;
  const ACT_SX = ACT_W / 1440, ACT_SY = ACT_H / 1880;
  const ACT_PIVOTS = {
    elbow:     { x: 1012 * ACT_SX, y: 1078 * ACT_SY },
    hairLeft:  { x: 218 * ACT_SX,  y: 512 * ACT_SY },
    hairRight: { x: 1242 * ACT_SX, y: 565 * ACT_SY },
  };

  // Sleep rig coordinates (540x684 = 1500x1900 scaled by 0.36)
  const SLP_W = 540, SLP_H = 684;
  const SLP_SX = SLP_W / 1500, SLP_SY = SLP_H / 1900;
  const SLP_PIVOTS = {
    bottomY: 1840 * SLP_SY,
    neck:    { x: 705 * SLP_SX,  y: 1135 * SLP_SY },
    bubble:  { x: 604 * SLP_SX,  y: 936 * SLP_SY },
    zStart:  { x: 1230 * SLP_SX, y: 620 * SLP_SY },
  };

  const activeLayers = {};
  const sleepLayers = {};
  let ready = false;

  // Live widget state
  let currentState = 'idle'; // 'idle' | 'awake' | 'working' | 'permission' | 'done' | 'error'
  let soundEnabled = true;
  let sleepBlend = 1.0; // 1 = full sleepy Murasa, 0 = full awake Murasa
  let bubbleTimer = null;
  let sleepTimer = null;
  let lastChimeTs = 0;

  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function smoothstep(e0, e1, x) {
    const k = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return k * k * (3 - 2 * k);
  }

  // Gentle synthesized nautical ship-bell chime (no external audio files needed!)
  let audioCtx = null;
  function playChime(kind) {
    if (!soundEnabled) return;
    const nowMs = Date.now();
    if (nowMs - lastChimeTs < 800) return;
    lastChimeTs = nowMs;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audioCtx.currentTime;
      const notes =
        kind === 'permission' ? [659.25, 880.0] :       // E5 -> A5 (alert nautical two-tone)
        kind === 'done'       ? [523.25, 659.25, 783.99] : // C5 -> E5 -> G5 (cheerful triad)
        kind === 'error'      ? [392.0, 311.13] : [];   // G4 -> Eb4 (soft reef warning)

      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0 + idx * 0.11);
        gain.gain.setValueAtTime(0.0001, t0 + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.09, t0 + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.11 + 0.42);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t0 + idx * 0.11);
        osc.stop(t0 + idx * 0.11 + 0.45);
      });
    } catch {}
  }

  function showBubble(state, message, detail, durationMs, sticky, source) {
    clearTimeout(bubbleTimer);
    if (!message) {
      bubbleEl.classList.remove('visible');
      return;
    }
    bubbleEl.className = `speech-bubble state-${state} visible`;
    if (source) {
      bubbleSourceEl.textContent = source;
      bubbleSourceEl.style.display = 'block';
    } else {
      bubbleSourceEl.style.display = 'none';
    }
    bubbleTitleEl.textContent = message;
    if (detail) {
      bubbleDetailEl.textContent = detail;
      bubbleDetailEl.style.display = 'block';
    } else {
      bubbleDetailEl.style.display = 'none';
    }
    if (!sticky && durationMs > 0) {
      bubbleTimer = setTimeout(() => {
        bubbleEl.classList.remove('visible');
      }, durationMs);
    }
  }

  function applyStatus(status) {
    if (!status) return;
    const prevState = currentState;
    currentState = status.state || 'idle';
    clearTimeout(sleepTimer);

    if (status.message) {
      showBubble(currentState, status.message, status.detail || '', status.bubbleDurationMs || 0, !!status.sticky, status.source || '');
    } else if (currentState === 'idle' || status.source === 'Codex' || (currentState === 'working' && prevState === 'permission')) {
      bubbleEl.classList.remove('visible');
    }

    if (status.message && (currentState === 'permission' || currentState === 'done' || currentState === 'error')) {
      playChime(currentState);
    }

    // After Job's Done / Awake / Error settles, gently drift back into sleepy anchor-hugging Murasa!
    if (currentState === 'done' || currentState === 'awake' || currentState === 'error') {
      const waitMs = Math.max((status.bubbleDurationMs || 12000) + 4000, 16000);
      sleepTimer = setTimeout(() => {
        currentState = 'idle';
      }, waitMs);
    }
  }

  bubbleEl.addEventListener('click', () => {
    bubbleEl.classList.remove('visible');
    window.murasaWidget.dismissBubble();
  });

  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.murasaWidget.openContextMenu();
  });

  function drawRotated(img, px, py, deg, w, h) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(deg * Math.PI / 180);
    ctx.translate(-px, -py);
    ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();
  }

  function drawGroundShadow(cx, cy, rx, ry, alpha) {
    if (alpha <= 0.005) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0.0,  'rgba(0, 0, 0, 0.34)');
    grad.addColorStop(0.40, 'rgba(0, 0, 0, 0.21)');
    grad.addColorStop(0.74, 'rgba(0, 0, 0, 0.06)');
    grad.addColorStop(1.0,  'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function renderActiveMurasa(nowSec, alpha) {
    if (alpha <= 0.005) return;
    // Slightly perkier wave when asking permission, classic 1Hz ±10° sine wave otherwise!
    const waveHz = currentState === 'permission' ? 1.5 : 1.0;
    const armDeg = 10.0 * Math.sin(2 * Math.PI * waveHz * nowSec);
    const hlDeg  =  0.65 * Math.sin(2 * Math.PI * 0.5 * nowSec - 0.25);
    const hrDeg  = -1.5  * Math.sin(2 * Math.PI * 0.5 * nowSec + 0.15);

    // Exact right-eye wink + closed smile (460ms hold inside 2.0s cycle!)
    const loopPos = (nowSec % 2.0) / 2.0;
    let eyeState = 'open';
    if ((loopPos >= 0.4583 && loopPos < 0.4792) || (loopPos >= 0.7083 && loopPos < 0.7292)) {
      eyeState = 'half';
    } else if (loopPos >= 0.4792 && loopPos < 0.7083) {
      eyeState = 'closed';
    }

    const cw = canvas.width, ch = canvas.height;
    const bottomMargin = ch * 0.065;
    const scale = Math.min(cw / ACT_W, (ch - bottomMargin) / ACT_H);
    const ox = (cw - ACT_W * scale) * 0.5;
    const oy = ch - bottomMargin - ACT_H * scale;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    // Soft neutral gacha ground shadow directly beneath her boots & anchor
    drawGroundShadow(258, 684, 184, 34, alpha);

    ctx.drawImage(activeLayers.body, 0, 0, ACT_W, ACT_H);
    drawRotated(activeLayers.hairLeft,  ACT_PIVOTS.hairLeft.x,  ACT_PIVOTS.hairLeft.y,  hlDeg, ACT_W, ACT_H);
    drawRotated(activeLayers.hairRight, ACT_PIVOTS.hairRight.x, ACT_PIVOTS.hairRight.y, hrDeg, ACT_W, ACT_H);
    drawRotated(activeLayers.forearm,   ACT_PIVOTS.elbow.x,     ACT_PIVOTS.elbow.y,     armDeg, ACT_W, ACT_H);
    ctx.drawImage(activeLayers.sleeveFront, 0, 0, ACT_W, ACT_H);
    if (eyeState === 'half') ctx.drawImage(activeLayers.eyesHalf, 0, 0, ACT_W, ACT_H);
    else if (eyeState === 'closed') ctx.drawImage(activeLayers.eyesClosed, 0, 0, ACT_W, ACT_H);

    ctx.restore();
  }

  function renderSleepyMurasa(nowSec, alpha) {
    if (alpha <= 0.005) return;
    const t = (nowSec % 4.0) / 4.0;
    const breath = Math.sin(2 * Math.PI * t);
    const bodyScaleY = 1.0 + 0.0075 * breath;
    const headDeg = 0.75 * Math.sin(2 * Math.PI * (t - 0.3 / 4.0));
    const bubbleScale = 0.95 - 0.15 * breath;
    const mouthAlpha = smoothstep(-0.15, 0.25, breath);

    const cw = canvas.width, ch = canvas.height;
    const bottomMargin = ch * 0.065;
    const scale = Math.min(cw / SLP_W, (ch - bottomMargin) / SLP_H);
    const ox = (cw - SLP_W * scale) * 0.5;
    const oy = ch - bottomMargin - SLP_H * scale;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    // Soft neutral gacha ground shadow directly beneath her sitting boots, coat & anchor
    drawGroundShadow(258, 666, 204 * (1 + 0.012 * breath), 36, alpha);

    const drawScaled = (img) => {
      ctx.save();
      ctx.translate(0, SLP_PIVOTS.bottomY);
      ctx.scale(1, bodyScaleY);
      ctx.translate(0, -SLP_PIVOTS.bottomY);
      ctx.drawImage(img, 0, 0, SLP_W, SLP_H);
      ctx.restore();
    };

    drawScaled(sleepLayers.body);

    const neckDy = (SLP_PIVOTS.neck.y - SLP_PIVOTS.bottomY) * (bodyScaleY - 1.0);
    ctx.save();
    ctx.translate(SLP_PIVOTS.neck.x, SLP_PIVOTS.neck.y + neckDy);
    ctx.rotate(headDeg * Math.PI / 180);
    ctx.translate(-SLP_PIVOTS.neck.x, -SLP_PIVOTS.neck.y);
    ctx.drawImage(sleepLayers.head, 0, 0, SLP_W, SLP_H);
    if (mouthAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = alpha * mouthAlpha;
      ctx.drawImage(sleepLayers.mouthOpen, 0, 0, SLP_W, SLP_H);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(SLP_PIVOTS.bubble.x, SLP_PIVOTS.bubble.y);
    ctx.scale(bubbleScale, bubbleScale);
    ctx.translate(-SLP_PIVOTS.bubble.x, -SLP_PIVOTS.bubble.y);
    ctx.drawImage(sleepLayers.bubble, 0, 0, SLP_W, SLP_H);
    ctx.restore();
    ctx.restore();

    ctx.drawImage(sleepLayers.anchor, 0, 0, SLP_W, SLP_H); // Static anchor in front of body & head!
    drawScaled(sleepLayers.handsFront);

    // Three rising spectral Zs using (t + i/3) mod 1
    const zImg = sleepLayers.zSprite;
    for (let i = 0; i < 3; i++) {
      const u = (t + i / 3) % 1;
      const za = 0.5 * (1 - Math.cos(2 * Math.PI * u));
      if (za <= 0.01) continue;
      const zScale = 0.44 + 0.64 * u;
      const zx = SLP_PIVOTS.zStart.x + (52 * u + 32 * Math.sin(2 * Math.PI * u)) * SLP_SX;
      const zy = SLP_PIVOTS.zStart.y - 470 * u * SLP_SY;
      const zw = zImg.naturalWidth * zScale * 0.72;
      const zh = zImg.naturalHeight * zScale * 0.72;
      ctx.save();
      ctx.globalAlpha = alpha * za;
      ctx.drawImage(zImg, zx - zw / 2, zy - zh / 2, zw, zh);
      ctx.restore();
    }

    ctx.restore();
  }

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  let lastFrameMs = performance.now();
  function loop(nowMs) {
    const dt = Math.min(0.1, (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;

    if (ready) {
      resizeCanvas();
      const targetSleep = currentState === 'idle' ? 1.0 : 0.0;
      const speed = 3.5; // smooth ~0.3s crossfade between awake & napping!
      sleepBlend += (targetSleep - sleepBlend) * Math.min(1, dt * speed);
      if (Math.abs(targetSleep - sleepBlend) < 0.005) sleepBlend = targetSleep;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const nowSec = nowMs / 1000;
      renderSleepyMurasa(nowSec, sleepBlend);
      renderActiveMurasa(nowSec, 1.0 - sleepBlend);
    }
    requestAnimationFrame(loop);
  }

  async function init() {
    const activeMap = {
      body: 'assets/active/body.png',
      forearm: 'assets/active/forearm.png',
      sleeveFront: 'assets/active/sleeve_front.png',
      hairLeft: 'assets/active/hair_left.png',
      hairRight: 'assets/active/hair_right.png',
      eyesHalf: 'assets/active/eyes_half.png',
      eyesClosed: 'assets/active/eyes_closed.png',
    };
    const sleepMap = {
      body: 'assets/sleep/body.png',
      anchor: 'assets/sleep/anchor.png',
      handsFront: 'assets/sleep/hands_front.png',
      head: 'assets/sleep/head.png',
      mouthOpen: 'assets/sleep/mouth_open.png',
      bubble: 'assets/sleep/bubble.png',
      zSprite: 'assets/sleep/z_sprite.png',
    };

    await Promise.all([
      ...Object.entries(activeMap).map(([k, s]) => loadImg(s).then(img => { activeLayers[k] = img; })),
      ...Object.entries(sleepMap).map(([k, s]) => loadImg(s).then(img => { sleepLayers[k] = img; })),
    ]);

    const initial = await window.murasaWidget.getInitialState();
    soundEnabled = initial.settings?.soundEnabled !== false;
    applyStatus(initial.status);

    window.murasaWidget.onStatusUpdate((st) => applyStatus(st));
    window.murasaWidget.onSettingsUpdate((cfg) => {
      soundEnabled = cfg?.soundEnabled !== false;
    });

    ready = true;
    requestAnimationFrame(loop);
  }

  init();
})();
