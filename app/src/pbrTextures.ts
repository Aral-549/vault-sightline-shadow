import * as THREE from 'three';

/**
 * Procedural, offline canvas textures for the stylised PBR skin. Each tile is 1 m x 1 m (UVs are metres),
 * at most 1024 px. Paint only: no locker grid, no labels, nothing that reads as scanned content.
 */
const MAX = 1024;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function tex(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function canvas(px: number) {
  const c = document.createElement('canvas');
  c.width = c.height = Math.min(px, MAX);
  return c;
}

/** Dark terrazzo / marble, #181e27, faint veins, thin brass seam on the tile edge (a seam every 1 m). */
export function floorTexture() {
  const c = canvas(1024), g = c.getContext('2d')!, n = c.width, r = rng(7);
  g.fillStyle = '#181e27'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 2600; i++) {                       // terrazzo chips
    const l = 30 + r() * 26;
    g.fillStyle = `rgba(${l},${l + 6},${l + 16},${0.18 + r() * 0.3})`;
    g.beginPath(); g.ellipse(r() * n, r() * n, 1 + r() * 4, 1 + r() * 3, r() * 3, 0, Math.PI * 2); g.fill();
  }
  g.lineCap = 'round';
  for (let i = 0; i < 9; i++) {                          // veins (shortcut: not wrapped, a faint cut may show at tile edges)
    let x = r() * n, y = r() * n, a = r() * Math.PI * 2;
    g.strokeStyle = `rgba(150,170,196,${0.05 + r() * 0.07})`; g.lineWidth = 0.8 + r() * 1.4;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 40; k++) { a += (r() - 0.5) * 0.7; x += Math.cos(a) * 14; y += Math.sin(a) * 14; g.lineTo(x, y); }
    g.stroke();
  }
  g.fillStyle = '#b08d4a';                               // brass seams, 3 px on two edges
  g.fillRect(0, 0, n, 3); g.fillRect(0, 0, 3, n);
  return tex(c);
}

/** Ribbed wall panel, #252d3a: vertical ribs 8 cm apart with a light edge and a dark groove. */
export function wallTexture() {
  const c = canvas(512), g = c.getContext('2d')!, n = c.width;
  g.fillStyle = '#252d3a'; g.fillRect(0, 0, n, n);
  const rib = n * 0.08;
  for (let x = 0; x < n; x += rib) {
    const gr = g.createLinearGradient(x, 0, x + rib, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0.38)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.05)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.10)'); gr.addColorStop(0.85, 'rgba(0,0,0,0.05)'); gr.addColorStop(1, 'rgba(0,0,0,0.38)');
    g.fillStyle = gr; g.fillRect(x, 0, rib, n);
  }
  return tex(c);
}

/** Plain brushed metal for furniture boxes. Fine horizontal grain only. */
export function metalTexture() {
  const c = canvas(256), g = c.getContext('2d')!, n = c.width, r = rng(21);
  g.fillStyle = '#5b6573'; g.fillRect(0, 0, n, n);
  for (let y = 0; y < n; y++) {
    const l = Math.round(r() * 60 - 30);
    g.fillStyle = l > 0 ? `rgba(255,255,255,${l / 400})` : `rgba(0,0,0,${-l / 300})`;
    g.fillRect(0, y, n, 1);
  }
  return tex(c);
}

/** Roughness and metalness come from the brief. */
export const FLOOR_PBR = { roughness: 0.24, metalness: 0.35 };
export const WALL_PBR = { roughness: 0.55, metalness: 0.45 };
export const METAL_PBR = { roughness: 0.38, metalness: 0.85 };
