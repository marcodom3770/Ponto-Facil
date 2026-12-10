import React, { useEffect, useRef } from 'react';
import {
  BackdropSpeed,
  BackgroundStyle,
  ThemeColor,
  computeCustomAccentTokens,
} from '../utils/punch-rules';

interface MatrixBackgroundProps {
  color: ThemeColor;
  customAccentHex?: string;
  enabled?: boolean;
  opacity?: number;
  isDarkMode?: boolean;
  backgroundStyle?: BackgroundStyle;
  speed?: BackdropSpeed;
  interactiveMouse?: boolean;
}

const COLOR_MAP: Record<
  Exclude<ThemeColor, 'custom'>,
  {
    darkHead: string;
    darkTrail: string;
    lightHead: string;
    lightTrail: string;
    lightRgb: string;
    darkRgb: string;
  }
> = {
  yellow: {
    darkHead: '#fef08a',
    darkTrail: '#eab308',
    lightHead: '#a16207',
    lightTrail: '#d97706',
    lightRgb: '217, 119, 6',
    darkRgb: '250, 204, 21',
  },
  green: {
    darkHead: '#bbf7d0',
    darkTrail: '#10b981',
    lightHead: '#047857',
    lightTrail: '#059669',
    lightRgb: '5, 150, 105',
    darkRgb: '16, 185, 129',
  },
  red: {
    darkHead: '#fecaca',
    darkTrail: '#ef4444',
    lightHead: '#b91c1c',
    lightTrail: '#dc2626',
    lightRgb: '220, 38, 38',
    darkRgb: '239, 68, 68',
  },
  blue: {
    darkHead: '#bae6fd',
    darkTrail: '#38bdf8',
    lightHead: '#0369a1',
    lightTrail: '#0284c7',
    lightRgb: '2, 132, 199',
    darkRgb: '56, 189, 248',
  },
  purple: {
    darkHead: '#f5d0fe',
    darkTrail: '#a855f7',
    lightHead: '#6d28d9',
    lightTrail: '#7c3aed',
    lightRgb: '124, 58, 237',
    darkRgb: '168, 85, 247',
  },
  orange: {
    darkHead: '#fed7aa',
    darkTrail: '#fb923c',
    lightHead: '#c2410c',
    lightTrail: '#ea580c',
    lightRgb: '234, 88, 12',
    darkRgb: '251, 146, 60',
  },
  teal: {
    darkHead: '#99f6e4',
    darkTrail: '#2dd4bf',
    lightHead: '#0f766e',
    lightTrail: '#0d9488',
    lightRgb: '13, 148, 136',
    darkRgb: '45, 212, 191',
  },
  pink: {
    darkHead: '#fbcfe8',
    darkTrail: '#f472b6',
    lightHead: '#be185d',
    lightTrail: '#db2777',
    lightRgb: '219, 39, 119',
    darkRgb: '244, 114, 182',
  },
  cyan: {
    darkHead: '#cffafe',
    darkTrail: '#22d3ee',
    lightHead: '#155e75',
    lightTrail: '#0891b2',
    lightRgb: '8, 145, 178',
    darkRgb: '34, 211, 238',
  },
  lime: {
    darkHead: '#ecfccb',
    darkTrail: '#a3e635',
    lightHead: '#3f6212',
    lightTrail: '#65a30d',
    lightRgb: '101, 163, 13',
    darkRgb: '163, 230, 53',
  },
  magenta: {
    darkHead: '#fae8ff',
    darkTrail: '#e879f9',
    lightHead: '#86198f',
    lightTrail: '#c026d3',
    lightRgb: '192, 38, 211',
    darkRgb: '232, 121, 249',
  },
  coral: {
    darkHead: '#ffe4e6',
    darkTrail: '#fb7185',
    lightHead: '#9f1239',
    lightTrail: '#e11d48',
    lightRgb: '225, 29, 72',
    darkRgb: '251, 113, 133',
  },
  onyx: {
    darkHead: '#f8fafc',
    darkTrail: '#cbd5e1',
    lightHead: '#020617',
    lightTrail: '#0f172a',
    lightRgb: '15, 23, 42',
    darkRgb: '226, 232, 240',
  },
  graphite: {
    darkHead: '#e2e8f0',
    darkTrail: '#94a3b8',
    lightHead: '#1e293b',
    lightTrail: '#334155',
    lightRgb: '51, 65, 85',
    darkRgb: '148, 163, 184',
  },
  navy: {
    darkHead: '#bfdbfe',
    darkTrail: '#60a5fa',
    lightHead: '#172554',
    lightTrail: '#1e3a8a',
    lightRgb: '30, 58, 138',
    darkRgb: '96, 165, 250',
  },
  cobalt: {
    darkHead: '#dbeafe',
    darkTrail: '#3b82f6',
    lightHead: '#1e40af',
    lightTrail: '#1d4ed8',
    lightRgb: '29, 78, 216',
    darkRgb: '59, 130, 246',
  },
  ocean: {
    darkHead: '#bae6fd',
    darkTrail: '#38bdf8',
    lightHead: '#082f49',
    lightTrail: '#0c4a6e',
    lightRgb: '12, 74, 110',
    darkRgb: '56, 189, 248',
  },
  forest: {
    darkHead: '#bbf7d0',
    darkTrail: '#4ade80',
    lightHead: '#052e16',
    lightTrail: '#14532d',
    lightRgb: '20, 83, 45',
    darkRgb: '74, 222, 128',
  },
  wine: {
    darkHead: '#fecdd3',
    darkTrail: '#fb7185',
    lightHead: '#4c0519',
    lightTrail: '#881337',
    lightRgb: '136, 19, 55',
    darkRgb: '251, 113, 133',
  },
  crimson: {
    darkHead: '#fee2e2',
    darkTrail: '#f87171',
    lightHead: '#450a0a',
    lightTrail: '#7f1d1d',
    lightRgb: '127, 29, 29',
    darkRgb: '248, 113, 113',
  },
  indigo: {
    darkHead: '#c7d2fe',
    darkTrail: '#818cf8',
    lightHead: '#1e1b4b',
    lightTrail: '#312e81',
    lightRgb: '49, 46, 129',
    darkRgb: '129, 140, 248',
  },
  plum: {
    darkHead: '#f3e8ff',
    darkTrail: '#c084fc',
    lightHead: '#3b0764',
    lightTrail: '#581c87',
    lightRgb: '88, 28, 135',
    darkRgb: '192, 132, 252',
  },
  espresso: {
    darkHead: '#fde68a',
    darkTrail: '#f59e0b',
    lightHead: '#290f02',
    lightTrail: '#451a03',
    lightRgb: '69, 26, 3',
    darkRgb: '245, 158, 11',
  },
  petrol: {
    darkHead: '#99f6e4',
    darkTrail: '#2dd4bf',
    lightHead: '#042f2e',
    lightTrail: '#115e59',
    lightRgb: '17, 94, 89',
    darkRgb: '45, 212, 191',
  },
};

export const MatrixBackground: React.FC<MatrixBackgroundProps> = ({
  color,
  customAccentHex = '#eab308',
  enabled = true,
  opacity = 0.22,
  isDarkMode = true,
  backgroundStyle = 'constellation',
  speed = 'normal',
  interactiveMouse = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: -1000,
    y: -1000,
    active: false,
  });

  const colors =
    color === 'custom'
      ? (() => {
          const tok = computeCustomAccentTokens(customAccentHex, isDarkMode);
          return {
            darkHead: '#ffffff',
            darkTrail: tok.accent,
            lightHead: tok.accentText,
            lightTrail: tok.accent,
            rgb: tok.rgb,
          };
        })()
      : (() => {
          const entry = COLOR_MAP[color] || COLOR_MAP.yellow;
          return {
            darkHead: entry.darkHead,
            darkTrail: entry.darkTrail,
            lightHead: entry.lightHead,
            lightTrail: entry.lightTrail,
            rgb: isDarkMode ? entry.darkRgb : entry.lightRgb,
          };
        })();

  const effectiveStyle: BackgroundStyle = !enabled ? 'minimal' : backgroundStyle;
  const speedMultiplier = speed === 'slow' ? 0.55 : speed === 'fast' ? 1.75 : 1.0;

  // Shared pointer tracker for all interactive backdrops
  useEffect(() => {
    if (!interactiveMouse || effectiveStyle === 'minimal') {
      pointerRef.current = { x: -1000, y: -1000, active: false };
      return;
    }

    const handleMove = (e: PointerEvent) => {
      pointerRef.current = { x: e.clientX, y: e.clientY, active: true };
    };
    const handleLeave = () => {
      pointerRef.current.active = false;
    };

    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerdown', handleMove, { passive: true });
    window.addEventListener('pointerleave', handleLeave);

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerdown', handleMove);
      window.removeEventListener('pointerleave', handleLeave);
    };
  }, [interactiveMouse, effectiveStyle]);

  // Canvas-rendered scenes
  useEffect(() => {
    const isCanvasScene =
      effectiveStyle === 'color_rain' ||
      effectiveStyle === 'lightning' ||
      effectiveStyle === 'fireflies' ||
      effectiveStyle === 'meteors' ||
      effectiveStyle === 'prism_waves' ||
      effectiveStyle === 'radar' ||
      effectiveStyle === 'matrix' ||
      effectiveStyle === 'constellation' ||
      effectiveStyle === 'waves' ||
      effectiveStyle === 'hexgrid' ||
      effectiveStyle === 'starfield';

    if (!isCanvasScene) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      initScene();
    };

    // Scene state variables
    const fontSize = 14;
    const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ#@$%&*+-=PNT';
    let drops: number[] = [];
    let nodes: Array<{ x: number; y: number; vx: number; vy: number; r: number }> = [];
    let stars: Array<{ x: number; y: number; z: number }> = [];
    let colorDrops: Array<{ x: number; y: number; len: number; vy: number; hue: number; w: number }> = [];
    let splashRipples: Array<{ x: number; y: number; r: number; alpha: number; hue: number }> = [];
    let fireflies: Array<{ x: number; y: number; vx: number; vy: number; r: number; pulse: number }> = [];
    let meteors: Array<{ x: number; y: number; vx: number; vy: number; len: number; hue: number }> = [];
    let bolts: Array<{ points: Array<{ x: number; y: number }>; branches: Array<Array<{ x: number; y: number }>>; alpha: number; hueOffset: number }> = [];
    let flashAlpha = 0;
    let boltCooldown = 18;
    let radarBlips: Array<{ angle: number; distRatio: number; alpha: number }> = [];
    let phase = 0;

    function buildBoltSegments(
      startX: number,
      startY: number,
      endX: number,
      endY: number,
      steps: number,
      jitter: number
    ) {
      const pts: Array<{ x: number; y: number }> = [{ x: startX, y: startY }];
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const bx = startX + (endX - startX) * t + (Math.random() - 0.5) * jitter;
        const by = startY + (endY - startY) * t + (Math.random() - 0.5) * (jitter * 0.25);
        pts.push({ x: bx, y: by });
      }
      pts.push({ x: endX, y: endY });
      return pts;
    }

    function spawnLightningBolt(targetX?: number, targetY?: number) {
      const sx = targetX !== undefined ? targetX + (Math.random() - 0.5) * 140 : Math.random() * width;
      const ex = targetX !== undefined ? targetX : sx + (Math.random() - 0.5) * 220;
      const ey = targetY !== undefined ? targetY : height * (0.45 + Math.random() * 0.48);
      const mainPts = buildBoltSegments(sx, 0, ex, ey, 11, 78);
      const branches: Array<Array<{ x: number; y: number }>> = [];
      for (let b = 2; b < mainPts.length - 2; b += 3) {
        if (Math.random() > 0.35) {
          const origin = mainPts[b];
          const bEndX = origin.x + (Math.random() - 0.5) * 160;
          const bEndY = origin.y + 50 + Math.random() * 140;
          branches.push(buildBoltSegments(origin.x, origin.y, bEndX, bEndY, 5, 36));
        }
      }
      bolts.push({ points: mainPts, branches, alpha: 1, hueOffset: Math.random() * 24 - 12 });
      flashAlpha = 0.22;
    }

    function initScene() {
      if (effectiveStyle === 'matrix') {
        const cols = Math.max(1, Math.floor(width / fontSize));
        drops = Array.from({ length: cols }, () => Math.floor(Math.random() * -40));
      } else if (effectiveStyle === 'color_rain') {
        const dropCount = Math.min(140, Math.max(55, Math.floor(width / 10)));
        colorDrops = Array.from({ length: dropCount }, (_, i) => ({
          x: Math.random() * width,
          y: Math.random() * height,
          len: 14 + Math.random() * 26,
          vy: (6.5 + Math.random() * 7.5) * speedMultiplier,
          hue: (i * 23 + Math.random() * 40) % 360,
          w: 1.4 + Math.random() * 1.4,
        }));
        splashRipples = [];
      } else if (effectiveStyle === 'lightning') {
        bolts = [];
        flashAlpha = 0;
        boltCooldown = 8;
        spawnLightningBolt();
      } else if (effectiveStyle === 'fireflies') {
        const count = Math.min(68, Math.max(26, Math.floor((width * height) / 20000)));
        fireflies = Array.from({ length: count }, () => ({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.9 * speedMultiplier,
          vy: (Math.random() - 0.5) * 0.9 * speedMultiplier,
          r: 2 + Math.random() * 3.4,
          pulse: Math.random() * Math.PI * 2,
        }));
      } else if (effectiveStyle === 'meteors') {
        const count = Math.min(26, Math.max(12, Math.floor(width / 65)));
        meteors = Array.from({ length: count }, (_, idx) => ({
          x: Math.random() * width * 1.2,
          y: Math.random() * height * 0.7 - height * 0.3,
          vx: -(4.2 + Math.random() * 4.5) * speedMultiplier,
          vy: (3.2 + Math.random() * 3.6) * speedMultiplier,
          len: 55 + Math.random() * 90,
          hue: (idx * 34) % 360,
        }));
      } else if (effectiveStyle === 'radar') {
        radarBlips = Array.from({ length: 14 }, () => ({
          angle: Math.random() * Math.PI * 2,
          distRatio: 0.2 + Math.random() * 0.72,
          alpha: Math.random() * 0.7,
        }));
      } else if (effectiveStyle === 'constellation') {
        const count = Math.min(85, Math.max(28, Math.floor((width * height) / 18000)));
        nodes = Array.from({ length: count }, () => ({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.65 * speedMultiplier,
          vy: (Math.random() - 0.5) * 0.65 * speedMultiplier,
          r: 1.5 + Math.random() * 1.6,
        }));
      } else if (effectiveStyle === 'starfield') {
        const starCount = Math.min(180, Math.max(70, Math.floor((width * height) / 10000)));
        stars = Array.from({ length: starCount }, () => ({
          x: (Math.random() - 0.5) * width * 1.4,
          y: (Math.random() - 0.5) * height * 1.4,
          z: Math.random() * width,
        }));
      }
    }

    initScene();
    window.addEventListener('resize', handleResize);
    ctx.clearRect(0, 0, width, height);

    let lastTime = 0;
    const fpsInterval = effectiveStyle === 'matrix' ? 1000 / (28 * speedMultiplier) : 1000 / 32;

    const render = (now: number) => {
      animId = requestAnimationFrame(render);
      const elapsed = now - lastTime;
      if (elapsed < fpsInterval) return;
      lastTime = now - (elapsed % fpsInterval);
      phase += 0.022 * speedMultiplier;

      const ptr = pointerRef.current;

      if (effectiveStyle === 'color_rain') {
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < colorDrops.length; i++) {
          const d = colorDrops[i];
          d.y += d.vy;
          d.hue = (d.hue + 0.65) % 360;

          if (interactiveMouse && ptr.active) {
            const dist = Math.hypot(d.x - ptr.x, d.y - ptr.y);
            if (dist < 110 && dist > 1) {
              d.x += ((d.x - ptr.x) / dist) * 2.4;
              if (Math.random() > 0.92 && splashRipples.length < 22) {
                splashRipples.push({ x: d.x, y: d.y, r: 3, alpha: 0.75, hue: d.hue });
              }
            }
          }

          if (d.y - d.len > height) {
            if (Math.random() > 0.62 && splashRipples.length < 22) {
              splashRipples.push({ x: d.x, y: height - 8, r: 2, alpha: 0.7, hue: d.hue });
            }
            d.y = -d.len - Math.random() * 80;
            d.x = Math.random() * width;
          }

          const grad = ctx.createLinearGradient(d.x, d.y - d.len, d.x, d.y);
          const sat = isDarkMode ? '94%' : '84%';
          const lum = isDarkMode ? '64%' : '46%';
          grad.addColorStop(0, `hsla(${d.hue}, ${sat}, ${lum}, 0)`);
          grad.addColorStop(0.75, `hsla(${d.hue}, ${sat}, ${lum}, 0.72)`);
          grad.addColorStop(1, `hsla(${(d.hue + 24) % 360}, 98%, ${isDarkMode ? '82%' : '38%'}, 0.95)`);

          ctx.strokeStyle = grad;
          ctx.lineWidth = d.w;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(d.x, d.y - d.len);
          ctx.lineTo(d.x, d.y);
          ctx.stroke();
        }

        for (let rIdx = splashRipples.length - 1; rIdx >= 0; rIdx--) {
          const rp = splashRipples[rIdx];
          rp.r += 1.5 * speedMultiplier;
          rp.alpha -= 0.045;
          if (rp.alpha <= 0) {
            splashRipples.splice(rIdx, 1);
            continue;
          }
          ctx.strokeStyle = `hsla(${rp.hue}, 92%, ${isDarkMode ? '70%' : '45%'}, ${rp.alpha.toFixed(2)})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y, rp.r * 1.4, rp.r * 0.45, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (effectiveStyle === 'lightning') {
        ctx.clearRect(0, 0, width, height);
        if (flashAlpha > 0.01) {
          ctx.fillStyle = `rgba(${colors.rgb}, ${flashAlpha.toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
          flashAlpha *= 0.84;
        }

        boltCooldown -= speedMultiplier;
        if (boltCooldown <= 0) {
          if (interactiveMouse && ptr.active && Math.random() > 0.35) {
            spawnLightningBolt(ptr.x, ptr.y);
          } else {
            spawnLightningBolt();
          }
          boltCooldown = 14 + Math.random() * 28;
        }

        for (let bIdx = bolts.length - 1; bIdx >= 0; bIdx--) {
          const bolt = bolts[bIdx];
          bolt.alpha -= 0.055 * speedMultiplier;
          if (bolt.alpha <= 0) {
            bolts.splice(bIdx, 1);
            continue;
          }

          ctx.save();
          ctx.shadowBlur = 14;
          ctx.shadowColor = `rgba(${colors.rgb}, ${(bolt.alpha * 0.9).toFixed(2)})`;
          ctx.strokeStyle = isDarkMode
            ? `rgba(255, 255, 255, ${bolt.alpha.toFixed(2)})`
            : `rgba(${colors.rgb}, ${bolt.alpha.toFixed(2)})`;
          ctx.lineWidth = 2.4;
          ctx.lineJoin = 'round';
          ctx.beginPath();
          bolt.points.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          });
          ctx.stroke();

          ctx.lineWidth = 1.1;
          ctx.strokeStyle = `rgba(${colors.rgb}, ${(bolt.alpha * 0.82).toFixed(2)})`;
          for (const br of bolt.branches) {
            ctx.beginPath();
            br.forEach((pt, idx) => {
              if (idx === 0) ctx.moveTo(pt.x, pt.y);
              else ctx.lineTo(pt.x, pt.y);
            });
            ctx.stroke();
          }
          ctx.restore();
        }
      } else if (effectiveStyle === 'fireflies') {
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < fireflies.length; i++) {
          const f = fireflies[i];
          f.pulse += 0.08 * speedMultiplier;
          f.x += f.vx + Math.sin(phase + i) * 0.28;
          f.y += f.vy + Math.cos(phase * 0.9 + i) * 0.28;
          if (f.x < -10) f.x = width + 10;
          if (f.x > width + 10) f.x = -10;
          if (f.y < -10) f.y = height + 10;
          if (f.y > height + 10) f.y = -10;

          if (interactiveMouse && ptr.active) {
            const dx = ptr.x - f.x;
            const dy = ptr.y - f.y;
            const d = Math.hypot(dx, dy);
            if (d < 200 && d > 16) {
              f.x += (dx / d) * 0.7 * speedMultiplier;
              f.y += (dy / d) * 0.7 * speedMultiplier;
            }
          }

          const glow = 0.35 + ((Math.sin(f.pulse) + 1) * 0.5) * 0.65;
          const rad = ctx.createRadialGradient(f.x, f.y, 0.5, f.x, f.y, f.r * 5.2);
          rad.addColorStop(0, isDarkMode ? `rgba(255, 255, 255, ${glow.toFixed(2)})` : `rgba(${colors.rgb}, ${glow.toFixed(2)})`);
          rad.addColorStop(0.35, `rgba(${colors.rgb}, ${(glow * 0.68).toFixed(2)})`);
          rad.addColorStop(1, `rgba(${colors.rgb}, 0)`);
          ctx.fillStyle = rad;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r * 5.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effectiveStyle === 'meteors') {
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < meteors.length; i++) {
          const m = meteors[i];
          m.x += m.vx;
          m.y += m.vy;
          if (interactiveMouse && ptr.active) {
            const dist = Math.hypot(m.x - ptr.x, m.y - ptr.y);
            if (dist < 140) {
              m.hue = (m.hue + 3) % 360;
            }
          }
          if (m.x < -140 || m.y > height + 140) {
            m.x = width * (0.25 + Math.random() * 0.95);
            m.y = -60 - Math.random() * 160;
          }
          const tailX = m.x - m.vx * (m.len / 6);
          const tailY = m.y - m.vy * (m.len / 6);
          const grad = ctx.createLinearGradient(tailX, tailY, m.x, m.y);
          grad.addColorStop(0, `hsla(${m.hue}, 92%, 62%, 0)`);
          grad.addColorStop(0.75, `rgba(${colors.rgb}, 0.72)`);
          grad.addColorStop(1, isDarkMode ? '#ffffff' : `rgba(${colors.rgb}, 1)`);

          ctx.strokeStyle = grad;
          ctx.lineWidth = 2.2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(m.x, m.y);
          ctx.stroke();

          ctx.fillStyle = isDarkMode ? '#ffffff' : `rgba(${colors.rgb}, 0.95)`;
          ctx.beginPath();
          ctx.arc(m.x, m.y, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effectiveStyle === 'prism_waves') {
        ctx.clearRect(0, 0, width, height);
        const ribbonCount = 10;
        for (let r = 0; r < ribbonCount; r++) {
          const hue = (phase * 28 + r * 32) % 360;
          const baseY = height * (0.16 + (r / ribbonCount) * 0.72);
          ctx.strokeStyle = `hsla(${hue}, ${isDarkMode ? '92%' : '82%'}, ${isDarkMode ? '64%' : '45%'}, ${isDarkMode ? '0.62' : '0.52'})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let x = 0; x <= width; x += 18) {
            let ripple = 0;
            if (interactiveMouse && ptr.active) {
              const d = Math.hypot(x - ptr.x, baseY - ptr.y);
              if (d < 230) ripple = Math.sin(d * 0.045 - phase * 2.4) * (1 - d / 230) * 26;
            }
            const y =
              baseY +
              Math.sin(x * 0.0055 + phase + r * 0.5) * 32 +
              Math.cos(x * 0.01 - phase * 0.9 + r) * 14 +
              ripple;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      } else if (effectiveStyle === 'radar') {
        ctx.clearRect(0, 0, width, height);
        const cx = width / 2 + (interactiveMouse && ptr.active ? (ptr.x - width / 2) * 0.08 : 0);
        const cy = height / 2 + (interactiveMouse && ptr.active ? (ptr.y - height / 2) * 0.08 : 0);
        const maxR = Math.min(width, height) * 0.46;

        for (let ring = 1; ring <= 4; ring++) {
          ctx.strokeStyle = `rgba(${colors.rgb}, ${(isDarkMode ? 0.24 : 0.2) - ring * 0.02})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(cx, cy, (maxR / 4) * ring, 0, Math.PI * 2);
          ctx.stroke();
        }

        const sweepAngle = phase * 1.15;
        ctx.strokeStyle = `rgba(${colors.rgb}, 0.72)`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(sweepAngle) * maxR, cy + Math.sin(sweepAngle) * maxR);
        ctx.stroke();

        const cone = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR);
        cone.addColorStop(0, `rgba(${colors.rgb}, 0.24)`);
        cone.addColorStop(1, `rgba(${colors.rgb}, 0.02)`);
        ctx.fillStyle = cone;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, maxR, sweepAngle - 0.55, sweepAngle);
        ctx.closePath();
        ctx.fill();

        for (const blip of radarBlips) {
          const diff = Math.abs(((sweepAngle - blip.angle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2));
          if (diff < 0.14) blip.alpha = 0.95;
          else blip.alpha = Math.max(0.12, blip.alpha * 0.97);
          const bx = cx + Math.cos(blip.angle) * (maxR * blip.distRatio);
          const by = cy + Math.sin(blip.angle) * (maxR * blip.distRatio);
          ctx.fillStyle = `rgba(${colors.rgb}, ${blip.alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(bx, by, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effectiveStyle === 'matrix') {
        ctx.fillStyle = isDarkMode ? 'rgba(7, 9, 13, 0.16)' : 'rgba(241, 244, 249, 0.25)';
        ctx.fillRect(0, 0, width, height);
        ctx.font = `${fontSize}px monospace`;
        const headColor = isDarkMode ? colors.darkHead : colors.lightHead;
        const trailColor = isDarkMode ? colors.darkTrail : colors.lightTrail;

        for (let i = 0; i < drops.length; i++) {
          const text = chars.charAt(Math.floor(Math.random() * chars.length));
          const x = i * fontSize;
          const y = drops[i] * fontSize;

          const nearMouse =
            interactiveMouse &&
            ptr.active &&
            Math.hypot(x - ptr.x, y - ptr.y) < 130;

          ctx.fillStyle = nearMouse ? '#ffffff' : headColor;
          ctx.fillText(text, x, y);

          ctx.fillStyle = trailColor;
          ctx.fillText(text, x, y - fontSize);

          if (y > height && Math.random() > 0.975) drops[i] = 0;
          drops[i]++;
        }
      } else if (effectiveStyle === 'constellation') {
        ctx.clearRect(0, 0, width, height);
        const linkDist = 145;

        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          n.x += n.vx;
          n.y += n.vy;
          if (n.x < 0 || n.x > width) n.vx *= -1;
          if (n.y < 0 || n.y > height) n.vy *= -1;

          // Subtle cursor attraction / energy
          if (interactiveMouse && ptr.active) {
            const dx = ptr.x - n.x;
            const dy = ptr.y - n.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 170 && dist > 18) {
              n.x += (dx / dist) * 0.45 * speedMultiplier;
              n.y += (dy / dist) * 0.45 * speedMultiplier;
            }
          }
        }

        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (dist < linkDist) {
              const alpha = (1 - dist / linkDist) * (isDarkMode ? 0.55 : 0.42);
              ctx.strokeStyle = `rgba(${colors.rgb}, ${alpha.toFixed(3)})`;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }

          if (interactiveMouse && ptr.active) {
            const pDist = Math.hypot(a.x - ptr.x, a.y - ptr.y);
            if (pDist < 190) {
              const alpha = (1 - pDist / 190) * 0.78;
              ctx.strokeStyle = `rgba(${colors.rgb}, ${alpha.toFixed(3)})`;
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(ptr.x, ptr.y);
              ctx.stroke();
            }
          }

          ctx.fillStyle = `rgba(${colors.rgb}, ${isDarkMode ? 0.85 : 0.75})`;
          ctx.beginPath();
          ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effectiveStyle === 'waves') {
        ctx.clearRect(0, 0, width, height);
        const lines = 9;
        for (let l = 0; l < lines; l++) {
          const baseY = height * (0.18 + (l / lines) * 0.72);
          const alpha = (0.25 + (l / lines) * 0.45) * (isDarkMode ? 1 : 0.85);
          ctx.strokeStyle = `rgba(${colors.rgb}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (let x = 0; x <= width; x += 18) {
            let ripple = 0;
            if (interactiveMouse && ptr.active) {
              const d = Math.hypot(x - ptr.x, baseY - ptr.y);
              if (d < 220) {
                ripple = Math.sin(d * 0.05 - phase * 2) * (1 - d / 220) * 24;
              }
            }
            const y =
              baseY +
              Math.sin(x * 0.005 + phase + l * 0.55) * 28 +
              Math.cos(x * 0.011 - phase * 0.8 + l) * 12 +
              ripple;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      } else if (effectiveStyle === 'hexgrid') {
        ctx.clearRect(0, 0, width, height);
        const size = 34;
        const hexW = size * Math.sqrt(3);
        const hexH = size * 1.5;
        const cols = Math.ceil(width / hexW) + 2;
        const rows = Math.ceil(height / hexH) + 2;

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const cx = c * hexW + (r % 2 === 1 ? hexW / 2 : 0);
            const cy = r * hexH;
            let boost = 0;
            if (interactiveMouse && ptr.active) {
              const dist = Math.hypot(cx - ptr.x, cy - ptr.y);
              if (dist < 180) boost = (1 - dist / 180) * 0.55;
            }
            const wave = (Math.sin(c * 0.35 + r * 0.35 + phase) + 1) * 0.1;
            const alpha = Math.min(0.85, (isDarkMode ? 0.14 : 0.12) + wave + boost);

            ctx.strokeStyle = `rgba(${colors.rgb}, ${alpha.toFixed(3)})`;
            ctx.lineWidth = boost > 0.1 ? 1.5 : 1;
            ctx.beginPath();
            for (let side = 0; side < 6; side++) {
              const ang = (Math.PI / 3) * side - Math.PI / 6;
              const px = cx + (size - 2) * Math.cos(ang);
              const py = cy + (size - 2) * Math.sin(ang);
              if (side === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.stroke();
            if (boost > 0.18) {
              ctx.fillStyle = `rgba(${colors.rgb}, ${(boost * 0.18).toFixed(3)})`;
              ctx.fill();
            }
          }
        }
      } else if (effectiveStyle === 'starfield') {
        ctx.clearRect(0, 0, width, height);
        const centerX =
          width / 2 + (interactiveMouse && ptr.active ? (ptr.x - width / 2) * 0.12 : 0);
        const centerY =
          height / 2 + (interactiveMouse && ptr.active ? (ptr.y - height / 2) * 0.12 : 0);

        for (let i = 0; i < stars.length; i++) {
          const s = stars[i];
          s.z -= 3.2 * speedMultiplier;
          if (s.z <= 1) {
            s.z = width;
            s.x = (Math.random() - 0.5) * width * 1.4;
            s.y = (Math.random() - 0.5) * height * 1.4;
          }
          const k = 220 / s.z;
          const sx = s.x * k + centerX;
          const sy = s.y * k + centerY;
          if (sx < 0 || sx > width || sy < 0 || sy > height) continue;

          const size = Math.max(0.7, (1 - s.z / width) * 3.4);
          const alpha = Math.min(0.95, (1 - s.z / width) * 1.15);
          ctx.fillStyle = `rgba(${colors.rgb}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    animId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', handleResize);
    };
  }, [
    effectiveStyle,
    color,
    customAccentHex,
    isDarkMode,
    speedMultiplier,
    interactiveMouse,
    colors.darkHead,
    colors.darkTrail,
    colors.lightHead,
    colors.lightTrail,
    colors.rgb,
  ]);

  if (effectiveStyle === 'minimal') {
    return null;
  }

  if (effectiveStyle === 'grid') {
    const lineColor = isDarkMode
      ? `rgba(${colors.rgb}, ${Math.max(0.08, Math.min(0.32, opacity * 0.9))})`
      : `rgba(${colors.rgb}, ${Math.max(0.08, Math.min(0.28, opacity * 0.78))})`;
    return (
      <div
        className="fixed inset-0 pointer-events-none z-0 transition-opacity duration-300"
        style={{
          backgroundImage: `linear-gradient(to right, ${lineColor} 1px, transparent 1px), linear-gradient(to bottom, ${lineColor} 1px, transparent 1px)`,
          backgroundSize: '36px 36px',
          maskImage: 'radial-gradient(ellipse 85% 75% at 50% 25%, black 55%, transparent 100%)',
        }}
      />
    );
  }

  if (effectiveStyle === 'aurora') {
    const glowStrength = Math.max(0.14, Math.min(0.45, opacity * 1.25));
    return (
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden transition-opacity duration-500">
        <div
          className="absolute -top-36 left-1/2 -translate-x-1/2 w-[900px] h-[440px] rounded-full blur-[120px]"
          style={{
            background: `radial-gradient(circle, rgba(${colors.rgb}, ${glowStrength}) 0%, transparent 70%)`,
          }}
        />
        <div
          className="absolute bottom-[-160px] right-[-100px] w-[560px] h-[560px] rounded-full blur-[130px]"
          style={{
            background: `radial-gradient(circle, rgba(${colors.rgb}, ${glowStrength * 0.65}) 0%, transparent 72%)`,
          }}
        />
      </div>
    );
  }

  // Canvas styles: matrix | constellation | waves | hexgrid | starfield
  const canvasOpacity =
    effectiveStyle === 'matrix'
      ? isDarkMode
        ? opacity
        : Math.min(0.45, opacity * 1.25)
      : isDarkMode
        ? Math.min(0.95, opacity * 2.1)
        : Math.min(0.75, opacity * 1.85);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 pointer-events-none transition-opacity duration-500 z-0"
      style={{ opacity: canvasOpacity }}
    />
  );
};
