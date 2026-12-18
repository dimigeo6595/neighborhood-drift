import * as THREE from 'three';

/**
 * All textures are drawn procedurally on canvases at startup:
 * no image files, so the whole game ships as one HTML file.
 */
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * One facade module = one window bay of one floor of a polykatoikia:
 * balcony slab, railing, a window/door with shutters (patzouria).
 * Tinted per building via vertex colors.
 */
export function facadeTexture(): THREE.CanvasTexture {
  const t = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#f2efe8';
    g.fillRect(0, 0, 128, 128);
    // window / balcony door
    g.fillStyle = '#3d4a55';
    g.fillRect(30, 26, 68, 70);
    g.fillStyle = '#6f8aa0';
    g.fillRect(36, 32, 26, 58);
    g.fillRect(66, 32, 26, 58);
    // green shutters (half open)
    g.fillStyle = '#4f7a5a';
    g.fillRect(18, 26, 12, 70);
    g.fillRect(98, 26, 12, 70);
    g.fillStyle = 'rgba(0,0,0,0.15)';
    for (let y = 28; y < 96; y += 5) {
      g.fillRect(18, y, 12, 1);
      g.fillRect(98, y, 12, 1);
    }
    // balcony slab
    g.fillStyle = '#d8d4cc';
    g.fillRect(0, 100, 128, 10);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 110, 128, 4);
    // railing
    g.fillStyle = 'rgba(40,40,40,0.75)';
    g.fillRect(0, 74, 128, 3);
    for (let x = 4; x < 128; x += 8) g.fillRect(x, 74, 2, 26);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function boostPadTexture(): THREE.CanvasTexture {
  const t = canvasTexture(128, 256, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#ff3d00');
    grad.addColorStop(1, '#ffb300');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 256);
    g.strokeStyle = '#fff6d0';
    g.lineWidth = 16;
    g.lineCap = 'round';
    for (let y = 40; y < 256; y += 85) {
      g.beginPath();
      g.moveTo(20, y + 30);
      g.lineTo(64, y - 10);
      g.lineTo(108, y + 30);
      g.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function checkerTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 64, (g) => {
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 4; y++) {
        g.fillStyle = (x + y) % 2 ? '#111' : '#fff';
        g.fillRect(x * 16, y * 16, 16, 16);
      }
    }
  });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

export function rampTexture(): THREE.CanvasTexture {
  const t = canvasTexture(64, 128, (g) => {
    g.fillStyle = '#1f6fe0';
    g.fillRect(0, 0, 64, 128);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 64, 10);
    g.fillRect(0, 64, 64, 10);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    for (let x = 0; x < 64; x += 16) g.fillRect(x, 0, 2, 128);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function asphaltTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#3a3b3f';
    g.fillRect(0, 0, 256, 256);
    // deterministic speckle noise
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 4000; i++) {
      const v = 40 + Math.floor(rnd() * 40);
      g.fillStyle = `rgb(${v},${v},${v + 4})`;
      g.fillRect(rnd() * 256, rnd() * 256, 2, 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function sidewalkTexture(): THREE.CanvasTexture {
  const t = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#c9c3b6';
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = 'rgba(0,0,0,0.18)';
    g.lineWidth = 2;
    for (let i = 0; i <= 128; i += 32) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, 128);
      g.moveTo(0, i);
      g.lineTo(128, i);
      g.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Red/white chevron stripes for the track barriers. */
export function barrierTexture(): THREE.CanvasTexture {
  const t = canvasTexture(128, 64, (g) => {
    g.fillStyle = '#f4f4f4';
    g.fillRect(0, 0, 128, 64);
    g.fillStyle = '#e8202a';
    for (let x = -64; x < 128; x += 64) {
      g.beginPath();
      g.moveTo(x, 64);
      g.lineTo(x + 32, 64);
      g.lineTo(x + 64, 0);
      g.lineTo(x + 32, 0);
      g.closePath();
      g.fill();
    }
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 56, 128, 8);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Corner warning board: yellow chevrons pointing left (flip with repeat.x = -1 for right turns). */
export function chevronTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 64, (g) => {
    g.fillStyle = '#111';
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#d4ff00';
    for (let x = 16; x < 256; x += 60) {
      g.beginPath();
      g.moveTo(x, 32);
      g.lineTo(x + 28, 6);
      g.lineTo(x + 46, 6);
      g.lineTo(x + 18, 32);
      g.lineTo(x + 46, 58);
      g.lineTo(x + 28, 58);
      g.closePath();
      g.fill();
    }
  });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** Facade bay with a cream tent awning over the balcony (very common in Athens). */
export function facadeAwningTexture(): THREE.CanvasTexture {
  const t = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#f2efe8';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#3d4a55';
    g.fillRect(30, 40, 68, 56);
    g.fillStyle = '#6f8aa0';
    g.fillRect(36, 46, 26, 46);
    g.fillRect(66, 46, 26, 46);
    // tent awning, slanted, with stripes
    for (let x = 4; x < 124; x += 10) {
      g.fillStyle = (x / 10) % 2 < 1 ? '#efe3c2' : '#d9c79a';
      g.fillRect(x, 6, 10, 34);
    }
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(4, 38, 120, 4);
    g.fillStyle = '#d8d4cc';
    g.fillRect(0, 100, 128, 10);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 110, 128, 4);
    g.fillStyle = 'rgba(40,40,40,0.75)';
    g.fillRect(0, 74, 128, 3);
    for (let x = 4; x < 128; x += 8) g.fillRect(x, 74, 2, 26);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Ground-floor shop front: glass, frame, a coloured sign band. */
export function shopTexture(): THREE.CanvasTexture {
  const signs = ['#1f5fa8', '#b8282d', '#2b7a3d', '#e0a321', '#6a3d8f', '#d2d2d2'];
  const t = canvasTexture(512, 128, (g) => {
    for (let i = 0; i < 4; i++) {
      const x = i * 128;
      g.fillStyle = '#e9e4da';
      g.fillRect(x, 0, 128, 128);
      g.fillStyle = signs[(i * 3 + 1) % signs.length];
      g.fillRect(x + 6, 6, 116, 22);
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.fillRect(x + 18, 14, 60 + ((i * 17) % 30), 6);
      g.fillStyle = '#2a3340';
      g.fillRect(x + 8, 34, 112, 90);
      g.fillStyle = '#7f9db5';
      g.fillRect(x + 12, 38, 50, 86);
      g.fillStyle = '#8fb0c6';
      g.fillRect(x + 66, 38, 50, 86);
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.fillRect(x + 14, 40, 10, 80);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Terracotta roof tiles. */
export function roofTileTexture(): THREE.CanvasTexture {
  const t = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#b4532f';
    g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 16) {
      g.fillStyle = 'rgba(60,20,10,0.35)';
      g.fillRect(0, y + 13, 128, 3);
      for (let x = (y / 16) % 2 ? 8 : 0; x < 128; x += 16) {
        g.fillStyle = 'rgba(255,190,150,0.18)';
        g.fillRect(x + 2, y + 2, 6, 10);
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Light 'crazy paving' stone, as in Greek squares. */
export function stoneTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#ddd5c4';
    g.fillRect(0, 0, 256, 256);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.strokeStyle = 'rgba(90,80,65,0.45)';
    g.lineWidth = 2;
    for (let i = 0; i < 70; i++) {
      const x = rnd() * 256;
      const y = rnd() * 256;
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 4; k++) g.lineTo(x + (rnd() - 0.5) * 70, y + (rnd() - 0.5) * 70);
      g.stroke();
    }
    for (let i = 0; i < 1500; i++) {
      const v = 190 + Math.floor(rnd() * 40);
      g.fillStyle = `rgba(${v},${v - 8},${v - 20},0.5)`;
      g.fillRect(rnd() * 256, rnd() * 256, 2, 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Reddish Attic soil with specks. */
export function dirtTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#9a6a45';
    g.fillRect(0, 0, 256, 256);
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 3000; i++) {
      const v = rnd();
      g.fillStyle = v < 0.5 ? 'rgba(70,45,28,0.35)' : 'rgba(190,150,110,0.35)';
      g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 3, 2 + rnd() * 3);
    }
    for (let i = 0; i < 60; i++) {
      g.fillStyle = 'rgba(80,110,50,0.35)';
      g.beginPath();
      g.arc(rnd() * 256, rnd() * 256, 3 + rnd() * 8, 0, Math.PI * 2);
      g.fill();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
