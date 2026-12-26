import * as THREE from 'three';
import { TIRE_COMPOUNDS, TireCompound } from '../types';

/**
 * Procedural 2x2 twill carbon fiber CanvasTexture for exposed aero/floor/suspension parts.
 */
export function createCarbonTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, size, size);

  const cell = 8;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const phase = ((x / cell) + (y / cell)) % 4;
      const bright = phase === 0 || phase === 1;
      const grad = ctx.createLinearGradient(x, y, x + cell, y + cell);
      if (bright) {
        grad.addColorStop(0, '#2a2f38');
        grad.addColorStop(0.5, '#1b1f26');
        grad.addColorStop(1, '#101318');
      } else {
        grad.addColorStop(0, '#101216');
        grad.addColorStop(0.5, '#1d222a');
        grad.addColorStop(1, '#0e1014');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, cell - 0.5, cell - 0.5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Procedural Pirelli tire sidewall texture supporting Soft / Medium / Hard / Inter / Wet compounds.
 * Uses transparent radial falloff at inner/outer edges so it blends seamlessly onto f1_2026.glb tires.
 */
export function createTireSidewallTexture(
  compound: TireCompound = 'soft'
): THREE.CanvasTexture {
  const cfg = TIRE_COMPOUNDS[compound];
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Rubber base matching f1_2026.glb Tire PBR dark rubber
  const radGrad = ctx.createRadialGradient(cx, cy, size * 0.24, cx, cy, size * 0.5);
  radGrad.addColorStop(0, '#111317');
  radGrad.addColorStop(0.55, '#15171c');
  radGrad.addColorStop(0.9, '#17191f');
  radGrad.addColorStop(1, '#131519');
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle concentric molding grooves
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 1.5;
  for (let r = 148; r <= 232; r += 16) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Pirelli compound color arcs (calibrated to ringGeometry [inner, outer] UV span)
  const ringR = size * 0.426;
  ctx.strokeStyle = cfg.color;
  ctx.lineWidth = 15;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0.28, 1.38);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, Math.PI + 0.28, Math.PI + 1.38);
  ctx.stroke();

  // Checkered flag speed ticks on the compound arcs
  ctx.strokeStyle = '#14161a';
  ctx.lineWidth = 4.5;
  for (let k = 0; k < 6; k++) {
    const a1 = 0.34 + k * 0.065;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a1) * (ringR - 9), cy + Math.sin(a1) * (ringR - 9));
    ctx.lineTo(cx + Math.cos(a1) * (ringR + 9), cy + Math.sin(a1) * (ringR + 9));
    ctx.stroke();
    const a2 = Math.PI + a1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a2) * (ringR - 9), cy + Math.sin(a2) * (ringR - 9));
    ctx.lineTo(cx + Math.cos(a2) * (ringR + 9), cy + Math.sin(a2) * (ringR + 9));
    ctx.stroke();
  }

  // Curved text helper
  const drawArcText = (text: string, radius: number, startAngle: number, step: number) => {
    ctx.save();
    ctx.fillStyle = cfg.color;
    ctx.font = '900 28px "Orbitron", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < text.length; i++) {
      const ang = startAngle + i * step;
      ctx.save();
      ctx.translate(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius);
      ctx.rotate(ang + Math.PI / 2);
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  };

  drawArcText('PIRELLI', ringR, -1.2, 0.138);
  const secondStep = cfg.brandText.length > 7 ? 0.112 : 0.142;
  const secondStart = Math.PI - cfg.brandText.length * secondStep * 0.5 - 0.52;
  drawArcText(cfg.brandText, ringR, secondStart, secondStep);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Clean blank pearl-white / light-silver primer texture (flipY=false for glTF UV standard)
 * used as the default base skin for all 12 teams before a custom livery is loaded.
 */
export function createBlankPrimerTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#eef1f5');
  grad.addColorStop(0.5, '#e2e6ec');
  grad.addColorStop(1, '#d8dde5');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = 4;
  return tex;
}
