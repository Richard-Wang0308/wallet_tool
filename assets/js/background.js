// Animated "neural network" behind the page. Pulses run along the links;
// window.TG_BG.burst() sends a wave of gold pulses (called on every new block).
(() => {
  'use strict';
  const canvas = document.getElementById('bg-net');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const LINK = 160;
  let w = 0, h = 0, dpr = 1;
  let nodes = [];
  let pulses = [];
  let raf = 0;
  let last = 0;

  function makeSprite(rgb, size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grd.addColorStop(0, `rgba(${rgb}, 1)`);
    grd.addColorStop(0.25, `rgba(${rgb}, 0.55)`);
    grd.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }
  const SPRITE_MINT = makeSprite('52, 245, 165', 48);
  const SPRITE_GOLD = makeSprite('255, 203, 92', 56);

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.max(26, Math.min(95, Math.round((w * h) / 15000)));
    nodes = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.25,
      vy: (Math.random() - 0.5) * 0.25,
      r: Math.random() * 1.3 + 0.6
    }));
    pulses = [];
    if (reduceMotion.matches) draw(0);
  }

  function neighbour(a) {
    let best = null;
    let bestD = LINK;
    for (const b of nodes) {
      if (b === a) continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < bestD && Math.random() < 0.6) { best = b; bestD = d; }
    }
    return best;
  }

  function spawn(gold) {
    if (!nodes.length || pulses.length > 40) return;
    const a = nodes[(Math.random() * nodes.length) | 0];
    const b = neighbour(a);
    if (b) pulses.push({ a, b, t: 0, speed: 0.0006 + Math.random() * 0.0008, gold });
  }

  function draw(dt) {
    ctx.clearRect(0, 0, w, h);

    for (const n of nodes) {
      n.x += n.vx * dt * 0.06;
      n.y += n.vy * dt * 0.06;
      if (n.x < -20) n.x = w + 20; else if (n.x > w + 20) n.x = -20;
      if (n.y < -20) n.y = h + 20; else if (n.y > h + 20) n.y = -20;
    }

    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < LINK * LINK) {
          const alpha = (1 - Math.sqrt(d2) / LINK) * 0.17;
          ctx.strokeStyle = `rgba(120, 180, 255, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    ctx.fillStyle = 'rgba(170, 205, 255, 0.55)';
    for (const n of nodes) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (dt > 0) {
      if (Math.random() < 0.035) spawn(false);
      pulses = pulses.filter((p) => (p.t += p.speed * dt) < 1);
    }
    for (const p of pulses) {
      const x = p.a.x + (p.b.x - p.a.x) * p.t;
      const y = p.a.y + (p.b.y - p.a.y) * p.t;
      const s = p.gold ? 26 : 20;
      const fade = Math.sin(p.t * Math.PI);
      ctx.globalAlpha = 0.35 + 0.65 * fade;
      ctx.drawImage(p.gold ? SPRITE_GOLD : SPRITE_MINT, x - s / 2, y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }

  function frame(ts) {
    const dt = Math.min(50, ts - (last || ts));
    last = ts;
    draw(dt);
    raf = requestAnimationFrame(frame);
  }

  function start() {
    cancelAnimationFrame(raf);
    last = 0;
    if (reduceMotion.matches) { draw(0); return; }
    raf = requestAnimationFrame(frame);
  }

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else start();
  });
  if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', start);

  window.TG_BG = {
    burst() {
      if (reduceMotion.matches || document.hidden) return;
      for (let i = 0; i < 10; i++) spawn(true);
    }
  };

  resize();
  start();
})();
