// Animated starfield background, signature stars and meteors, which follow
// the theme. It draws behind the app, outside React.
//
// Background stars are drawn on a 2D canvas so each star has its own twinkle
// period, phase, and warmth — scintillation that reads as per-star rather
// than whole-layer. Layers parallax to the cursor by depth. The Milky Way,
// nebula ghosts, signature stars with spikes, and meteors stay in CSS.

import { onPrefs, reducedMotion, resolvedTheme } from "@starlove/ui/prefs";

/** Starts the sky behind the app (once the theme is on <html>, so its first sync sees it). */
export function startStarscape(): void {
  const starscape = startSky();
  scheduleMeteor();
  // The sticky topbar gets a tinted glass panel once the page scrolls.
  const updateScrolled = (): void => {
    document.body.classList.toggle("is-scrolled", window.scrollY > 4);
  };
  window.addEventListener("scroll", updateScrolled, { passive: true });
  updateScrolled();
  // A theme or motion change, from a control, another tab or the OS.
  onPrefs(() => starscape.sync());
}

interface Star {
  x: number;
  y: number;
  size: number;
  depth: number;
  glow: number;
  rgb: [number, number, number];
  period: number;
  phase: number;
  amp: number;
  baseAlpha: number;
}

function startSky(): { sync: () => void } {
  const grain = document.querySelector<HTMLElement>(".grain");
  if (!grain) return { sync: () => undefined };

  buildSignatureStars(grain);

  const canvas = document.createElement("canvas");
  canvas.className = "starfield-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const milkyWay = grain.querySelector(".milky-way");
  if (milkyWay && milkyWay.nextSibling) {
    grain.insertBefore(canvas, milkyWay.nextSibling);
  } else if (milkyWay) {
    grain.appendChild(canvas);
  } else {
    grain.insertBefore(canvas, grain.firstChild);
  }

  const context = canvas.getContext("2d");
  if (!context) return { sync: () => undefined };
  const ctx: CanvasRenderingContext2D = context;
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  let width = 0;
  let height = 0;
  let stars: Star[] = [];
  let rafId = 0;
  let running = false;

  // Eased mouse position, normalized to [-0.5, 0.5]. Lerp gives inertia.
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };

  function resize(): void {
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * DPR);
    canvas.height = Math.round(height * DPR);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    buildStars();
  }

  function buildStars(): void {
    // Star count scales with viewport area so wide screens don't read empty.
    const density = (width * height) / (1440 * 900);
    const layers: { count: number; depth: number; sizes: [number, number][]; glow: number }[] = [
      { count: Math.round(320 * density), depth: 0.12, sizes: [[1, 0.9], [1.4, 0.1]], glow: 0 },
      { count: Math.round(160 * density), depth: 0.30, sizes: [[1, 0.5], [1.6, 0.4], [2.4, 0.1]], glow: 1.8 },
      { count: Math.round(44 * density),  depth: 0.58, sizes: [[1.8, 0.5], [2.6, 0.38], [3.6, 0.12]], glow: 2.4 }
    ];
    const rng = mulberry32(0xc0ffee);
    stars = [];
    for (const layer of layers) {
      for (let i = 0; i < layer.count; i++) {
        const size = pickWeighted(rng(), layer.sizes);
        stars.push({
          x: rng() * width,
          y: rng() * height,
          size,
          depth: layer.depth,
          glow: size >= 2 ? layer.glow : 0,
          rgb: pickStarColor(rng()),
          period: 2.2 + rng() * 5.4,
          phase: rng() * Math.PI * 2,
          amp: 0.25 + rng() * 0.5,
          baseAlpha: size < 1.5 ? 0.45 + rng() * 0.28 : 0.55 + rng() * 0.22
        });
      }
    }
  }

  function pickStarColor(r: number): [number, number, number] {
    if (r < 0.80) return [255, 255, 255];
    if (r < 0.93) return [255, 222, 186];
    return [195, 218, 255];
  }

  function onPointerMove(e: PointerEvent): void {
    if (!width || !height) return;
    mouse.tx = e.clientX / width - 0.5;
    mouse.ty = e.clientY / height - 0.5;
  }

  function frame(t: number): void {
    mouse.x += (mouse.tx - mouse.x) * 0.06;
    mouse.y += (mouse.ty - mouse.y) * 0.06;

    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = "lighter";

    const time = t / 1000;
    const parallaxPx = 70;

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      if (!s) continue;
      const pulse = 0.5 + 0.5 * Math.sin(time * ((2 * Math.PI) / s.period) + s.phase);
      const alpha = s.baseAlpha * (1 - s.amp + s.amp * pulse);
      const px = s.x - mouse.x * s.depth * parallaxPx;
      const py = s.y - mouse.y * s.depth * parallaxPx;
      const [r, g, b] = s.rgb;

      if (s.glow > 0) {
        // Glowed stars: soft halo + circular core (arc, not rect) so the
        // bright center doesn't read as a square at larger zoom levels.
        const radius = s.size * s.glow;
        const grad = ctx.createRadialGradient(px, py, 0, px, py, radius);
        grad.addColorStop(0, `rgba(${r},${g},${b},${alpha * 0.85})`);
        grad.addColorStop(0.35, `rgba(${r},${g},${b},${alpha * 0.3})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, s.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Sub-pixel dim stars: fillRect is fine — they're one device pixel.
        const half = s.size / 2;
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
        ctx.fillRect(px - half, py - half, s.size, s.size);
      }
    }

    ctx.globalCompositeOperation = "source-over";
    if (running) rafId = requestAnimationFrame(frame);
  }

  function drawStaticFrame(): void {
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = "lighter";
    for (const s of stars) {
      const [r, g, b] = s.rgb;
      ctx.fillStyle = `rgba(${r},${g},${b},${s.baseAlpha})`;
      if (s.glow > 0) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const half = s.size / 2;
        ctx.fillRect(s.x - half, s.y - half, s.size, s.size);
      }
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function start(): void {
    if (running) return;
    running = true;
    rafId = requestAnimationFrame(frame);
  }

  function stop(): void {
    running = false;
    cancelAnimationFrame(rafId);
  }

  function sync(): void {
    const isDark = resolvedTheme() === "dark";
    const reduced = reducedMotion();
    if (!isDark) {
      stop();
      ctx.clearRect(0, 0, width, height);
      return;
    }
    if (!stars.length) resize();
    if (reduced || document.hidden) {
      stop();
      drawStaticFrame();
    } else {
      start();
    }
  }

  window.addEventListener("resize", () => {
    resize();
    sync();
  }, { passive: true });
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("visibilitychange", sync);

  resize();
  sync();
  return { sync };
}

function buildSignatureStars(grain: HTMLElement): void {
  grain.querySelectorAll(".signature-star").forEach((el) => el.remove());
  const rng = mulberry32(0x5ca1e5);
  const SIG_COUNT = 7;
  for (let i = 0; i < SIG_COUNT; i++) {
    const star = document.createElement("div");
    star.className = "signature-star";
    star.setAttribute("aria-hidden", "true");
    star.style.left = (6 + rng() * 88).toFixed(2) + "%";
    star.style.top = (8 + rng() * 78).toFixed(2) + "%";
    star.style.animationDelay = (-rng() * 4.8).toFixed(2) + "s";
    grain.appendChild(star);
  }
}

/* Shooting stars — rare streaks that cross the sky. CSS handles the trail
   and fade; JS picks the trajectory and reschedules the next one. */
function scheduleMeteor(): void {
  const delay = 14000 + Math.random() * 28000;
  setTimeout(spawnMeteor, delay);
}

function spawnMeteor(): void {
  const isDark = resolvedTheme() === "dark";
  const reduced = reducedMotion();
  const grain = document.querySelector(".grain");
  if (!isDark || reduced || document.hidden || !grain) {
    scheduleMeteor();
    return;
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const startX = Math.random() * vw * 0.6;
  const startY = Math.random() * vh * 0.55;
  const distance = 380 + Math.random() * 520;
  const angleDeg = 18 + Math.random() * 26;
  const rad = (angleDeg * Math.PI) / 180;
  const endX = startX + Math.cos(rad) * distance;
  const endY = startY + Math.sin(rad) * distance;

  const m = document.createElement("div");
  m.className = "meteor";
  m.setAttribute("aria-hidden", "true");
  m.style.setProperty("--from-x", `${startX}px`);
  m.style.setProperty("--from-y", `${startY}px`);
  m.style.setProperty("--to-x", `${endX}px`);
  m.style.setProperty("--to-y", `${endY}px`);
  m.style.setProperty("--angle", `${angleDeg}deg`);
  grain.appendChild(m);
  m.addEventListener("animationend", () => m.remove(), { once: true });

  scheduleMeteor();
}

function pickWeighted(r: number, table: [number, number][]): number {
  let acc = 0;
  for (const [value, weight] of table) {
    acc += weight;
    if (r < acc) return value;
  }
  return table[table.length - 1]?.[0] ?? 1;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function (): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
