import { Actor } from '@/paint/rig/actor';
(window as any).Actor = Actor;
(window as any).renderStill = (spec: any, frames: number[], w: number, h: number, bg = '#e8dcc4') => {
  const a = new Actor(spec);
  const c = document.createElement('canvas'); c.width = w * frames.length; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height);
  frames.forEach((f, i) => { ctx.save(); ctx.beginPath(); ctx.rect(i * w, 0, w, h); ctx.clip(); ctx.translate(i * w, 0); ctx.strokeStyle='#b8a888'; ctx.beginPath(); ctx.moveTo(0, spec.y); ctx.lineTo(w, spec.y); ctx.stroke(); a.draw(ctx, f); ctx.restore(); });
  return c.toDataURL('image/png');
};
(window as any).renderSeq = (spec: any, n: number, w: number, h: number, bg = '#e8dcc4', follow = true) => {
  const a = new Actor(spec);
  const out: string[] = [];
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  for (let f = 0; f < n; f++) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const tr = follow ? (a as any).tl.at(f).travel * spec.height / 1000 : 0;
    ctx.translate(-tr, 0);
    ctx.strokeStyle = '#a89878'; ctx.lineWidth = 2;
    for (let x = Math.floor(tr / 80) * 80 - 80; x < tr + w + 80; x += 80) { ctx.beginPath(); ctx.moveTo(x, spec.y); ctx.lineTo(x + 30, spec.y + 12); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(tr - 10, spec.y); ctx.lineTo(tr + w + 10, spec.y); ctx.stroke();
    a.draw(ctx, f);
    out.push(c.toDataURL('image/jpeg', 0.9));
  }
  return out;
};
(window as any).renderScene = (spec: any, n: number, w: number, h: number) => {
  const a = new Actor(spec);
  const bg = document.createElement('canvas'); bg.width = w; bg.height = h;
  const b = bg.getContext('2d')!;
  const sky = b.createLinearGradient(0, 0, 0, h * 0.62); sky.addColorStop(0, '#7d8aa3'); sky.addColorStop(0.55, '#d9a77d'); sky.addColorStop(1, '#f0c48e');
  b.fillStyle = sky; b.fillRect(0, 0, w, h);
  const sun = b.createRadialGradient(w * 0.78, h * 0.48, 0, w * 0.78, h * 0.48, h * 0.5); sun.addColorStop(0, 'rgba(255,236,190,0.9)'); sun.addColorStop(0.15, 'rgba(255,220,160,0.5)'); sun.addColorStop(1, 'rgba(255,200,140,0)');
  b.fillStyle = sun; b.fillRect(0, 0, w, h);
  const hill = (y: number, amp: number, col: string, seed: number) => { b.beginPath(); b.moveTo(0, h); for (let x = 0; x <= w; x += 8) b.lineTo(x, y + Math.sin(x * 0.004 + seed) * amp + Math.sin(x * 0.011 + seed * 2) * amp * 0.4); b.lineTo(w, h); b.closePath(); b.fillStyle = col; b.fill(); };
  hill(h * 0.6, 26, '#b98a6e', 1); hill(h * 0.68, 18, '#c99a72', 3); hill(h * 0.78, 10, '#d8ad7e', 5);
  const ground = b.createLinearGradient(0, h * 0.8, 0, h); ground.addColorStop(0, '#d9b083'); ground.addColorStop(1, '#c79a6c');
  b.fillStyle = ground; b.fillRect(0, h * 0.82, w, h);
  for (let i = 0; i < 90; i++) { const x = (i * 97.3) % w, y = h * 0.84 + ((i * 53.1) % (h * 0.15)); b.fillStyle = 'rgba(120,80,50,0.35)'; b.beginPath(); b.ellipse(x, y, 3 + (i % 4), 1.5 + (i % 3) * 0.5, 0, 0, Math.PI * 2); b.fill(); }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const out: string[] = [];
  for (let f = 0; f < n; f++) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bg, 0, 0);
    // 그림자
    const tr = (a as any).tl.at(f).travel * spec.height / 1000;
    ctx.fillStyle = 'rgba(80,45,25,0.28)'; ctx.beginPath(); ctx.ellipse(spec.x + tr, spec.y + 2, spec.height * 0.17, spec.height * 0.022, 0, 0, Math.PI * 2); ctx.fill();
    a.draw(ctx, f);
    out.push(c.toDataURL('image/jpeg', 0.92));
  }
  return out;
};
