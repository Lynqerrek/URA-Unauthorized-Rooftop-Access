import * as THREE from 'three';

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

export interface ProceduralTextureSet {
  asphalt: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  grass: THREE.CanvasTexture;
  stucco: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  brownTile: THREE.CanvasTexture;
  crate: THREE.CanvasTexture;
  blackDenim: THREE.CanvasTexture;
  pelvisDenim: THREE.CanvasTexture;
  denimBump: THREE.CanvasTexture;
  blackTank: THREE.CanvasTexture;
  abdomenTank: THREE.CanvasTexture;
  teeSleeve: THREE.CanvasTexture;
  sleeveBump: THREE.CanvasTexture;
  chestBump: THREE.CanvasTexture;
  abdomenBump: THREE.CanvasTexture;
  armBump: THREE.CanvasTexture;
  sneakerYellow: THREE.CanvasTexture;
  duffel: THREE.CanvasTexture;
  duffelBump: THREE.CanvasTexture;
  beltTex: THREE.CanvasTexture;
  capBack: THREE.CanvasTexture;
  head: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

function finalizeBumpTexture(canvas: HTMLCanvasElement, maxAnisotropy: number): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const aniso = Math.max(1, maxAnisotropy);

  // 1. Sun-bleached Los Santos Asphalt
  const [asphC, asphCtx] = makeCanvas(512, 512);
  asphCtx.fillStyle = '#393b3f';
  asphCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 14000; i++) {
    const x = (i * 73) % 512;
    const y = (i * 197 + Math.floor(i / 7) * 31) % 512;
    const v = 46 + ((i * 19) % 28);
    asphCtx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    asphCtx.fillRect(x, y, 2, 2);
  }
  asphCtx.strokeStyle = 'rgba(22, 23, 25, 0.55)';
  asphCtx.lineWidth = 2;
  asphCtx.beginPath();
  asphCtx.moveTo(40, 120);
  asphCtx.lineTo(150, 148);
  asphCtx.lineTo(240, 134);
  asphCtx.moveTo(310, 380);
  asphCtx.lineTo(420, 415);
  asphCtx.stroke();
  const asphalt = finalizeTexture(asphC, aniso, 16, 16);

  // 2. Sidewalk Concrete Slabs
  const [concC, concCtx] = makeCanvas(512, 512);
  concCtx.fillStyle = '#a7a298';
  concCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8000; i++) {
    const x = (i * 89) % 512;
    const y = (i * 223) % 512;
    const v = 148 + ((i * 13) % 30);
    concCtx.fillStyle = `rgb(${v},${v - 3},${v - 8})`;
    concCtx.fillRect(x, y, 2, 2);
  }
  concCtx.strokeStyle = 'rgba(65, 62, 56, 0.45)';
  concCtx.lineWidth = 4;
  for (let p = 0; p <= 512; p += 128) {
    concCtx.beginPath();
    concCtx.moveTo(p, 0);
    concCtx.lineTo(p, 512);
    concCtx.stroke();
    concCtx.beginPath();
    concCtx.moveTo(0, p);
    concCtx.lineTo(512, p);
    concCtx.stroke();
  }
  const concrete = finalizeTexture(concC, aniso, 8, 8);

  // 3. Dry SoCal Lawn Grass
  const [grassC, grassCtx] = makeCanvas(512, 512);
  grassCtx.fillStyle = '#5a6b38';
  grassCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 12000; i++) {
    const x = (i * 61) % 512;
    const y = (i * 167) % 512;
    const g = 88 + ((i * 23) % 40);
    const r = 72 + ((i * 17) % 34);
    grassCtx.fillStyle = `rgb(${r},${g},${42 + (i % 18)})`;
    grassCtx.fillRect(x, y, 2, 4);
  }
  const grass = finalizeTexture(grassC, aniso, 14, 14);

  // 4. Warm Stucco House Wall
  const [stucC, stucCtx] = makeCanvas(256, 256);
  stucCtx.fillStyle = '#d7c8af';
  stucCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const x = (i * 53) % 256;
    const y = (i * 113) % 256;
    const v = 195 + (i % 28);
    stucCtx.fillStyle = `rgb(${v},${v - 14},${v - 32})`;
    stucCtx.fillRect(x, y, 2, 2);
  }
  const stucco = finalizeTexture(stucC, aniso, 2, 2);

  // 5. Weathered Fence Wood
  const [woodC, woodCtx] = makeCanvas(256, 256);
  woodCtx.fillStyle = '#7b5a3c';
  woodCtx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 32) {
    woodCtx.fillStyle = x % 64 === 0 ? '#745437' : '#826142';
    woodCtx.fillRect(x, 0, 30, 256);
    woodCtx.fillStyle = '#47311e';
    woodCtx.fillRect(x + 30, 0, 2, 256);
  }
  for (let i = 0; i < 1600; i++) {
    const x = (i * 41) % 256;
    const y = (i * 97) % 256;
    woodCtx.fillStyle = 'rgba(40,25,12,0.16)';
    woodCtx.fillRect(x, y, 1, 14);
  }
  const wood = finalizeTexture(woodC, aniso, 3, 1);

  // 5b. Simple Brown Tile (Test Door)
  const [tileC, tileCtx] = makeCanvas(256, 256);
  tileCtx.fillStyle = '#5c3820';
  tileCtx.fillRect(0, 0, 256, 256);
  const tileSize = 64;
  for (let ty = 0; ty < 4; ty++) {
    for (let tx = 0; tx < 4; tx++) {
      const shade = (tx + ty) % 2 === 0 ? '#7c4e2d' : '#744829';
      tileCtx.fillStyle = shade;
      tileCtx.fillRect(tx * tileSize + 2, ty * tileSize + 2, tileSize - 4, tileSize - 4);
      tileCtx.fillStyle = 'rgba(255,220,190,0.06)';
      tileCtx.fillRect(tx * tileSize + 2, ty * tileSize + 2, tileSize - 4, 3);
    }
  }
  const brownTile = finalizeTexture(tileC, aniso, 2, 3);

  // 6. Shipping Crate / Parkour Block
  const [crateC, crateCtx] = makeCanvas(256, 256);
  crateCtx.fillStyle = '#9c784d';
  crateCtx.fillRect(0, 0, 256, 256);
  crateCtx.strokeStyle = '#5c4124';
  crateCtx.lineWidth = 18;
  crateCtx.strokeRect(9, 9, 238, 238);
  crateCtx.lineWidth = 12;
  crateCtx.beginPath();
  crateCtx.moveTo(16, 16);
  crateCtx.lineTo(240, 240);
  crateCtx.moveTo(240, 16);
  crateCtx.lineTo(16, 240);
  crateCtx.stroke();
  const crate = finalizeTexture(crateC, aniso, 1, 1);

  // 7. Baggy Black/Charcoal 90s Selvedge Denim (512x512 twill weave, whiskers, pocket seams, honeycombs & hem)
  const [blkDenimC, blkDenimCtx] = makeCanvas(512, 512);
  const blkGrad = blkDenimCtx.createLinearGradient(0, 0, 512, 0);
  blkGrad.addColorStop(0, '#141518');
  blkGrad.addColorStop(0.24, '#1b1c20');
  blkGrad.addColorStop(0.5, '#222429');
  blkGrad.addColorStop(0.76, '#1b1c20');
  blkGrad.addColorStop(1, '#141518');
  blkDenimCtx.fillStyle = blkGrad;
  blkDenimCtx.fillRect(0, 0, 512, 512);

  // Authentic 3x1 diagonal twill grain + subtle slub threads
  for (let i = -512; i < 1024; i += 4) {
    blkDenimCtx.strokeStyle = i % 8 === 0 ? 'rgba(255,255,255,0.024)' : 'rgba(0,0,0,0.14)';
    blkDenimCtx.lineWidth = 1;
    blkDenimCtx.beginPath();
    blkDenimCtx.moveTo(i, 0);
    blkDenimCtx.lineTo(i - 512, 512);
    blkDenimCtx.stroke();
  }
  for (let y = 0; y < 512; y += 3) {
    blkDenimCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.09)';
    blkDenimCtx.fillRect(0, y, 512, 1);
  }

  // Soft natural charcoal thigh wash & hip whiskers (centered at front x=256)
  const thighWash = blkDenimCtx.createRadialGradient(256, 175, 16, 256, 175, 128);
  thighWash.addColorStop(0, 'rgba(136, 132, 122, 0.16)');
  thighWash.addColorStop(0.65, 'rgba(110, 108, 102, 0.07)');
  thighWash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  blkDenimCtx.fillStyle = thighWash;
  blkDenimCtx.fillRect(110, 56, 292, 230);

  // Subtle front whiskering creases near hip & knee honeycombs
  blkDenimCtx.strokeStyle = 'rgba(0,0,0,0.34)';
  blkDenimCtx.lineWidth = 3;
  for (const wy of [48, 66, 84]) {
    blkDenimCtx.beginPath();
    blkDenimCtx.moveTo(192, wy - 6);
    blkDenimCtx.quadraticCurveTo(256, wy + 8, 320, wy - 6);
    blkDenimCtx.stroke();
  }
  for (const ky of [258, 272, 286]) {
    blkDenimCtx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    blkDenimCtx.fillRect(150, ky, 212, 5);
    blkDenimCtx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    blkDenimCtx.fillRect(170, ky - 3, 172, 2);
  }
  // Stacked ankle folds + crisp double-stitched hem cuff
  for (const ay of [438, 456, 472]) {
    blkDenimCtx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    blkDenimCtx.fillRect(0, ay, 512, 6);
  }
  blkDenimCtx.fillStyle = '#121316';
  blkDenimCtx.fillRect(0, 488, 512, 24);
  blkDenimCtx.setLineDash([7, 4]);
  blkDenimCtx.strokeStyle = '#6c5a38';
  blkDenimCtx.lineWidth = 2;
  blkDenimCtx.beginPath();
  blkDenimCtx.moveTo(0, 492);
  blkDenimCtx.lineTo(512, 492);
  blkDenimCtx.moveTo(0, 498);
  blkDenimCtx.lineTo(512, 498);
  blkDenimCtx.stroke();
  blkDenimCtx.setLineDash([]);

  // Felled outer & inner double-stitched seams (x=128 and x=384)
  for (const sx of [125, 381]) {
    blkDenimCtx.fillStyle = 'rgba(0,0,0,0.45)';
    blkDenimCtx.fillRect(sx - 2, 0, 12, 512);
    blkDenimCtx.fillStyle = '#4c463a';
    blkDenimCtx.fillRect(sx, 0, 2, 512);
    blkDenimCtx.fillRect(sx + 6, 0, 2, 512);
  }
  const blackDenim = finalizeTexture(blkDenimC, aniso, 1, 1);

  // 7b. Pelvis 5-Pocket Selvedge Denim (fly J-stitch, curved front pockets, coin pocket, copper rivets & rear pockets)
  const [pelDenimC, pelDenimCtx] = makeCanvas(512, 512);
  pelDenimCtx.drawImage(blkDenimC, 0, 0);
  // Crisp waistband top edge & tobacco topstitch
  pelDenimCtx.fillStyle = '#15161a';
  pelDenimCtx.fillRect(0, 72, 512, 36);
  pelDenimCtx.setLineDash([6, 3]);
  pelDenimCtx.strokeStyle = '#7c6640';
  pelDenimCtx.lineWidth = 2;
  pelDenimCtx.beginPath();
  pelDenimCtx.moveTo(0, 82);
  pelDenimCtx.lineTo(512, 82);
  pelDenimCtx.moveTo(0, 102);
  pelDenimCtx.lineTo(512, 102);
  // Center front J-stitch fly
  pelDenimCtx.moveTo(256, 108);
  pelDenimCtx.lineTo(256, 250);
  pelDenimCtx.moveTo(268, 108);
  pelDenimCtx.lineTo(268, 226);
  pelDenimCtx.quadraticCurveTo(268, 252, 256, 256);
  // Curved front slash pockets + fifth coin pocket on right hip
  pelDenimCtx.moveTo(154, 112);
  pelDenimCtx.quadraticCurveTo(172, 178, 214, 198);
  pelDenimCtx.moveTo(358, 112);
  pelDenimCtx.quadraticCurveTo(340, 178, 298, 198);
  pelDenimCtx.stroke();
  pelDenimCtx.strokeRect(172, 128, 32, 26);
  pelDenimCtx.setLineDash([]);
  // Antique copper pocket rivets
  pelDenimCtx.fillStyle = '#b68544';
  for (const [rx, ry] of [
    [156, 116],
    [214, 196],
    [298, 196],
    [356, 116],
    [172, 130],
    [204, 130],
  ]) {
    pelDenimCtx.beginPath();
    pelDenimCtx.arc(rx, ry, 3.6, 0, Math.PI * 2);
    pelDenimCtx.fill();
  }
  // Rear patch pockets (centered near x=68 and x=444 on back face)
  for (const px of [24, 396]) {
    pelDenimCtx.fillStyle = 'rgba(0,0,0,0.22)';
    pelDenimCtx.fillRect(px, 152, 92, 118);
    pelDenimCtx.setLineDash([6, 3]);
    pelDenimCtx.strokeStyle = '#74603c';
    pelDenimCtx.lineWidth = 2;
    pelDenimCtx.strokeRect(px + 4, 156, 84, 108);
    pelDenimCtx.setLineDash([]);
  }
  const pelvisDenim = finalizeTexture(pelDenimC, aniso, 1, 1);

  // 7c. Denim Twill & Knee/Hem Crease Bump Map
  const [denBC, denBCtx] = makeCanvas(512, 512);
  denBCtx.fillStyle = '#808080';
  denBCtx.fillRect(0, 0, 512, 512);
  for (let i = -512; i < 1024; i += 4) {
    denBCtx.strokeStyle = i % 8 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    denBCtx.lineWidth = 1;
    denBCtx.beginPath();
    denBCtx.moveTo(i, 0);
    denBCtx.lineTo(i - 512, 512);
    denBCtx.stroke();
  }
  for (const ky of [258, 272, 286, 438, 456, 472]) {
    denBCtx.fillStyle = '#505050';
    denBCtx.fillRect(110, ky, 292, 5);
    denBCtx.fillStyle = '#a4a4a4';
    denBCtx.fillRect(110, ky - 3, 292, 3);
  }
  for (const sx of [125, 381]) {
    denBCtx.fillStyle = '#a8a8a8';
    denBCtx.fillRect(sx + 1, 0, 6, 512);
  }
  denBCtx.fillStyle = '#9c9c9c';
  denBCtx.fillRect(0, 490, 512, 16);
  const denimBump = finalizeBumpTexture(denBC, aniso);

  // 8. Streetwear Heavyweight Combed-Cotton Crewneck Tee Upper Torso (512x512)
  // Full short-sleeve shirt chest: crisp 360° ribbed crewneck collar + shoulder flatlock seams (no sleeveless holes)
  const [tankC, tankCtx] = makeCanvas(512, 512);
  tankCtx.fillStyle = '#1d2026';
  tankCtx.fillRect(0, 0, 512, 512);

  // Fine heavyweight jersey micro-knit texture + subtle heather grain
  for (let y = 0; y < 512; y += 3) {
    tankCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.08)';
    tankCtx.fillRect(0, y, 512, 1);
  }
  for (let x = 0; x < 512; x += 4) {
    tankCtx.fillStyle = x % 8 === 0 ? 'rgba(255,255,255,0.024)' : 'rgba(0,0,0,0.075)';
    tankCtx.fillRect(x, 48, 2, 464);
  }

  // Soft tailored drape & underarm shadow
  const tankAO = tankCtx.createLinearGradient(0, 0, 0, 512);
  tankAO.addColorStop(0, 'rgba(255,255,255,0.045)');
  tankAO.addColorStop(0.55, 'rgba(0,0,0,0.05)');
  tankAO.addColorStop(1, 'rgba(0,0,0,0.24)');
  tankCtx.fillStyle = tankAO;
  tankCtx.fillRect(0, 0, 512, 512);

  // Subtle sculpted upper-pec fabric highlights & under-pec shadow fold (front x=256)
  const sternalShadow = tankCtx.createLinearGradient(246, 165, 266, 165);
  sternalShadow.addColorStop(0, 'rgba(0,0,0,0)');
  sternalShadow.addColorStop(0.5, 'rgba(0,0,0,0.34)');
  sternalShadow.addColorStop(1, 'rgba(0,0,0,0)');
  tankCtx.fillStyle = sternalShadow;
  tankCtx.fillRect(244, 175, 24, 165);

  for (const px of [214, 298]) {
    const pecHi = tankCtx.createRadialGradient(px, 232, 6, px, 232, 42);
    pecHi.addColorStop(0, 'rgba(255,255,255,0.06)');
    pecHi.addColorStop(1, 'rgba(255,255,255,0)');
    tankCtx.fillStyle = pecHi;
    tankCtx.fillRect(px - 44, 188, 88, 88);

    const pecUnder = tankCtx.createRadialGradient(px, 286, 6, px, 286, 48);
    pecUnder.addColorStop(0, 'rgba(0,0,0,0.34)');
    pecUnder.addColorStop(1, 'rgba(0,0,0,0)');
    tankCtx.fillStyle = pecUnder;
    tankCtx.fillRect(px - 50, 236, 100, 96);
  }

  // Tailored flatlock side seams & subtle armhole inset stitch lines (left x=128, right x=384)
  for (const ax of [128, 384]) {
    tankCtx.fillStyle = 'rgba(0,0,0,0.28)';
    tankCtx.fillRect(ax - 2, 110, 4, 402);
    tankCtx.setLineDash([4, 3]);
    tankCtx.strokeStyle = '#323640';
    tankCtx.lineWidth = 1.5;
    tankCtx.beginPath();
    tankCtx.moveTo(ax - 26, 68);
    tankCtx.quadraticCurveTo(ax, 198, ax + 26, 68);
    tankCtx.stroke();
    tankCtx.setLineDash([]);
  }

  // Crisp 360° Ribbed Crewneck Collar + subtle collarbone skin opening
  const collarYAt = (x: number) => 28 + 38 * Math.exp(-Math.pow((x - 256) / 62, 2));
  tankCtx.fillStyle = '#865439';
  tankCtx.beginPath();
  tankCtx.moveTo(0, 0);
  tankCtx.lineTo(512, 0);
  for (let x = 512; x >= 0; x -= 8) {
    tankCtx.lineTo(x, collarYAt(x));
  }
  tankCtx.closePath();
  tankCtx.fill();

  // Ribbed knit collar band + coverstitch border
  tankCtx.fillStyle = '#292c35';
  tankCtx.beginPath();
  for (let x = 0; x <= 512; x += 8) {
    if (x === 0) tankCtx.moveTo(x, collarYAt(x));
    else tankCtx.lineTo(x, collarYAt(x));
  }
  for (let x = 512; x >= 0; x -= 8) {
    tankCtx.lineTo(x, collarYAt(x) + 18);
  }
  tankCtx.closePath();
  tankCtx.fill();

  // Fine collar rib notches & double-needle stitch line
  tankCtx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let x = 0; x < 512; x += 5) {
    tankCtx.fillRect(x, collarYAt(x) + 1, 2, 16);
  }
  tankCtx.setLineDash([5, 3]);
  tankCtx.strokeStyle = '#3c404c';
  tankCtx.lineWidth = 1.5;
  tankCtx.beginPath();
  for (let x = 0; x <= 512; x += 8) {
    if (x === 0) tankCtx.moveTo(x, collarYAt(x) + 21);
    else tankCtx.lineTo(x, collarYAt(x) + 21);
  }
  tankCtx.stroke();
  tankCtx.setLineDash([]);

  const blackTank = finalizeTexture(tankC, aniso, 1, 1);

  // 8b. Seamless Lower Crewneck Tee + Double-Needle Bottom Hem & Subtle Compression Shading
  const [abC, abCtx] = makeCanvas(512, 512);
  abCtx.fillStyle = '#1d2026';
  abCtx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 3) {
    abCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.08)';
    abCtx.fillRect(0, y, 512, 1);
  }
  for (let x = 0; x < 512; x += 4) {
    abCtx.fillStyle = x % 8 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.07)';
    abCtx.fillRect(x, 0, 2, 512);
  }
  const abAO = abCtx.createLinearGradient(0, 0, 0, 512);
  abAO.addColorStop(0, 'rgba(0,0,0,0.06)');
  abAO.addColorStop(0.75, 'rgba(0,0,0,0.14)');
  abAO.addColorStop(1, 'rgba(0,0,0,0.34)');
  abCtx.fillStyle = abAO;
  abCtx.fillRect(0, 0, 512, 512);
  for (const sx of [128, 384]) {
    abCtx.fillStyle = 'rgba(0,0,0,0.28)';
    abCtx.fillRect(sx - 2, 0, 4, 452);
  }
  // Center linea alba groove & 6-pack ab highlights
  const lineaGrad = abCtx.createLinearGradient(246, 0, 266, 0);
  lineaGrad.addColorStop(0, 'rgba(0,0,0,0)');
  lineaGrad.addColorStop(0.5, 'rgba(0,0,0,0.32)');
  lineaGrad.addColorStop(1, 'rgba(0,0,0,0)');
  abCtx.fillStyle = lineaGrad;
  abCtx.fillRect(245, 36, 22, 410);
  for (const rowY of [118, 228, 342]) {
    for (const side of [-1, 1]) {
      const cx = 256 + side * 26;
      const hi = abCtx.createRadialGradient(cx, rowY - 8, 3, cx, rowY, 26);
      hi.addColorStop(0, 'rgba(255,255,255,0.055)');
      hi.addColorStop(1, 'rgba(255,255,255,0)');
      abCtx.fillStyle = hi;
      abCtx.fillRect(cx - 28, rowY - 30, 56, 60);
    }
    abCtx.fillStyle = 'rgba(0,0,0,0.18)';
    abCtx.fillRect(216, rowY + 34, 80, 6);
  }
  // Crisp folded double-stitched tee bottom hem
  abCtx.fillStyle = '#242730';
  abCtx.fillRect(0, 450, 512, 62);
  abCtx.setLineDash([6, 3]);
  abCtx.strokeStyle = '#3c404c';
  abCtx.lineWidth = 2;
  abCtx.beginPath();
  abCtx.moveTo(0, 456);
  abCtx.lineTo(512, 456);
  abCtx.moveTo(0, 463);
  abCtx.lineTo(512, 463);
  abCtx.stroke();
  abCtx.setLineDash([]);
  const abdomenTank = finalizeTexture(abC, aniso, 1, 1);

  // 8b-2. Fitted Short-Sleeve Jersey Texture & Cuff Topstitching (256x256)
  // Lathe v goes 0 (inner sleeve cuff cap) -> 0.22 (cuff outer rim) -> 1.0 (top shoulder dome)
  const [slvC, slvCtx] = makeCanvas(256, 256);
  slvCtx.fillStyle = '#1d2026';
  slvCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    slvCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.024)' : 'rgba(0,0,0,0.085)';
    slvCtx.fillRect(0, y, 256, 1);
  }
  for (let x = 0; x < 256; x += 4) {
    slvCtx.fillStyle = x % 8 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.075)';
    slvCtx.fillRect(x, 0, 2, 256);
  }
  // Underarm seam & natural fabric crease shadows
  slvCtx.fillStyle = 'rgba(0,0,0,0.22)';
  slvCtx.fillRect(126, 68, 4, 140);
  // Dark interior lining past cuff lip (canvas y > 198 -> v < 0.22)
  slvCtx.fillStyle = '#111216';
  slvCtx.fillRect(0, 200, 256, 56);
  // Crisp folded sleeve cuff band + double-needle twin topstitch lines
  slvCtx.fillStyle = '#242730';
  slvCtx.fillRect(0, 174, 256, 26);
  slvCtx.setLineDash([5, 3]);
  slvCtx.strokeStyle = '#3e434f';
  slvCtx.lineWidth = 1.6;
  slvCtx.beginPath();
  slvCtx.moveTo(0, 178);
  slvCtx.lineTo(256, 178);
  slvCtx.moveTo(0, 184);
  slvCtx.lineTo(256, 184);
  slvCtx.stroke();
  slvCtx.setLineDash([]);
  const teeSleeve = finalizeTexture(slvC, aniso, 1, 1);

  const [slvBC, slvBCtx] = makeCanvas(256, 256);
  slvBCtx.fillStyle = '#808080';
  slvBCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    slvBCtx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    slvBCtx.fillRect(0, y, 256, 1);
  }
  slvBCtx.fillStyle = '#a8a8a8';
  slvBCtx.fillRect(0, 174, 256, 24);
  slvBCtx.fillStyle = '#484848';
  slvBCtx.fillRect(0, 172, 256, 2);
  const sleeveBump = finalizeBumpTexture(slvBC, aniso);

  // 8c. Chest Anatomical Bump Map (sculpted pec shelf, sternal cleft, serratus, back lats)
  const [cbC, cbCtx] = makeCanvas(512, 512);
  cbCtx.fillStyle = '#808080';
  cbCtx.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 8) {
    cbCtx.fillStyle = 'rgba(255,255,255,0.04)';
    cbCtx.fillRect(x, 72, 2, 440);
  }
  for (const side of [-1, 1]) {
    const px = 256 + side * 40;
    const pGrad = cbCtx.createRadialGradient(px, 240, 8, px, 240, 52);
    pGrad.addColorStop(0, '#c8c8c8');
    pGrad.addColorStop(0.75, '#a0a0a0');
    pGrad.addColorStop(1, 'rgba(128,128,128,0)');
    cbCtx.fillStyle = pGrad;
    cbCtx.fillRect(px - 56, 186, 112, 112);

    // Lower pec cut groove
    cbCtx.strokeStyle = '#383838';
    cbCtx.lineWidth = 7;
    cbCtx.beginPath();
    cbCtx.moveTo(256 + side * 8, 286);
    cbCtx.quadraticCurveTo(256 + side * 42, 304, 256 + side * 78, 272);
    cbCtx.stroke();

    // Serratus rib chevrons on lateral ribcage
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const sy = 335 + sIdx * 34;
      const sx = 256 + side * 84;
      const ser = cbCtx.createRadialGradient(sx, sy, 3, sx, sy, 22);
      ser.addColorStop(0, '#aeaeae');
      ser.addColorStop(1, 'rgba(128,128,128,0)');
      cbCtx.fillStyle = ser;
      cbCtx.fillRect(sx - 24, sy - 24, 48, 48);
    }

    // Back latissimus & shoulder blade separation
    const bx = side < 0 ? 58 : 454;
    const latG = cbCtx.createRadialGradient(bx, 250, 8, bx, 250, 54);
    latG.addColorStop(0, '#bbbbbb');
    latG.addColorStop(1, 'rgba(128,128,128,0)');
    cbCtx.fillStyle = latG;
    cbCtx.fillRect(bx - 56, 194, 112, 112);
  }
  // Midline sternum groove & spine valley
  const sternG = cbCtx.createLinearGradient(246, 0, 266, 0);
  sternG.addColorStop(0, 'rgba(128,128,128,0)');
  sternG.addColorStop(0.5, '#3a3a3a');
  sternG.addColorStop(1, 'rgba(128,128,128,0)');
  cbCtx.fillStyle = sternG;
  cbCtx.fillRect(245, 175, 22, 155);
  const chestBump = finalizeBumpTexture(cbC, aniso);

  // 8d. Abdomen Anatomical Bump Map (crisp 6-pack abs, linea alba, tendinous intersections & obliques)
  const [abBC, abBCtx] = makeCanvas(512, 512);
  abBCtx.fillStyle = '#808080';
  abBCtx.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 8) {
    abBCtx.fillStyle = 'rgba(255,255,255,0.035)';
    abBCtx.fillRect(x, 0, 2, 512);
  }
  // 6-pack domes
  for (const rowY of [112, 226, 344]) {
    for (const side of [-1, 1]) {
      const cx = 256 + side * 25;
      const dom = abBCtx.createRadialGradient(cx, rowY, 4, cx, rowY, 27);
      dom.addColorStop(0, '#dedede');
      dom.addColorStop(0.7, '#aaaaaa');
      dom.addColorStop(1, 'rgba(128,128,128,0)');
      abBCtx.fillStyle = dom;
      abBCtx.fillRect(cx - 28, rowY - 28, 56, 56);
    }
    // Horizontal tendinous groove between ab rows
    abBCtx.fillStyle = 'rgba(52,52,52,0.72)';
    abBCtx.fillRect(216, rowY + 34, 80, 9);
  }
  // Linea alba center groove + semilunaris side framing grooves
  for (const gx of [256, 214, 298]) {
    const gr = abBCtx.createLinearGradient(gx - 8, 0, gx + 8, 0);
    gr.addColorStop(0, 'rgba(128,128,128,0)');
    gr.addColorStop(0.5, gx === 256 ? '#323232' : '#4a4a4a');
    gr.addColorStop(1, 'rgba(128,128,128,0)');
    abBCtx.fillStyle = gr;
    abBCtx.fillRect(gx - 8, 42, 16, 385);
  }
  // Oblique V-cut ridges
  for (const side of [-1, 1]) {
    const ox = 256 + side * 74;
    const obG = abBCtx.createRadialGradient(ox, 295, 6, ox, 295, 42);
    obG.addColorStop(0, '#b8b8b8');
    obG.addColorStop(1, 'rgba(128,128,128,0)');
    abBCtx.fillStyle = obG;
    abBCtx.fillRect(ox - 44, 240, 88, 120);
  }
  const abdomenBump = finalizeBumpTexture(abBC, aniso);

  // 8e. Arm / Deltoid Muscle Bump Map (phiStart=0: x=0/512 front bicep, x=128/384 side groove, x=256 tricep)
  const [armBC, armBCtx] = makeCanvas(512, 512);
  armBCtx.fillStyle = '#808080';
  armBCtx.fillRect(0, 0, 512, 512);
  // Subtle natural skin grain
  for (let i = 0; i < 4200; i++) {
    const x = (i * 67) % 512;
    const y = (i * 151) % 512;
    armBCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)';
    armBCtx.fillRect(x, y, 2, 2);
  }
  // Front bicep peak + cephalic vein ridge (x ~ 0 / 512)
  for (const bx of [0, 512]) {
    const biG = armBCtx.createRadialGradient(bx, 256, 12, bx, 256, 92);
    biG.addColorStop(0, '#c8c8c8');
    biG.addColorStop(1, 'rgba(128,128,128,0)');
    armBCtx.fillStyle = biG;
    armBCtx.fillRect(Math.max(0, bx - 92), 140, 184, 240);
  }
  // Lateral brachialis / bicep-tricep separation grooves
  for (const gx of [128, 384]) {
    const divG = armBCtx.createLinearGradient(gx - 18, 0, gx + 18, 0);
    divG.addColorStop(0, 'rgba(128,128,128,0)');
    divG.addColorStop(0.5, '#464646');
    divG.addColorStop(1, 'rgba(128,128,128,0)');
    armBCtx.fillStyle = divG;
    armBCtx.fillRect(gx - 18, 90, 36, 360);
  }
  // Rear tricep horseshoe heads (x ~ 256)
  for (const tx of [224, 288]) {
    const triG = armBCtx.createRadialGradient(tx, 210, 6, tx, 210, 52);
    triG.addColorStop(0, '#c2c2c2');
    triG.addColorStop(1, 'rgba(128,128,128,0)');
    armBCtx.fillStyle = triG;
    armBCtx.fillRect(tx - 54, 150, 108, 140);
  }
  const armBump = finalizeBumpTexture(armBC, aniso);

  // 9. Black Suede & Leather Low-Top Sneaker with Bright Yellow/Gold Laces, Eyestay & Cream Trim
  const [shoeYC, shoeYCtx] = makeCanvas(256, 256);
  shoeYCtx.fillStyle = '#15161a';
  shoeYCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1600; i++) {
    const x = (i * 43) % 256;
    const y = (i * 97) % 256;
    shoeYCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.06)';
    shoeYCtx.fillRect(x, y, 2, 2);
  }
  // Stitched suede overlay panels
  shoeYCtx.strokeStyle = '#31343d';
  shoeYCtx.lineWidth = 3;
  shoeYCtx.strokeRect(10, 14, 236, 172);
  shoeYCtx.setLineDash([4, 3]);
  shoeYCtx.strokeStyle = '#525663';
  shoeYCtx.lineWidth = 1.5;
  shoeYCtx.strokeRect(16, 20, 224, 160);
  shoeYCtx.setLineDash([]);
  // Cream foxing stripe & crisp pinstripe
  shoeYCtx.fillStyle = '#efece2';
  shoeYCtx.fillRect(0, 196, 256, 60);
  shoeYCtx.fillStyle = '#141518';
  shoeYCtx.fillRect(0, 202, 256, 4);
  // Yellow/gold tongue mesh, metal eyelets & flat woven crisscross laces
  shoeYCtx.fillStyle = '#e2b32d';
  shoeYCtx.fillRect(54, 38, 148, 114);
  shoeYCtx.fillStyle = '#c4951e';
  for (let ty = 44; ty < 146; ty += 10) {
    shoeYCtx.fillRect(58, ty, 140, 2);
  }
  shoeYCtx.strokeStyle = '#18191e';
  shoeYCtx.lineWidth = 8;
  for (let ly = 50; ly <= 134; ly += 28) {
    shoeYCtx.beginPath();
    shoeYCtx.moveTo(50, ly);
    shoeYCtx.lineTo(206, ly + 15);
    shoeYCtx.moveTo(206, ly);
    shoeYCtx.lineTo(50, ly + 15);
    shoeYCtx.stroke();
    shoeYCtx.fillStyle = '#d4b45c';
    shoeYCtx.beginPath();
    shoeYCtx.arc(46, ly, 4, 0, Math.PI * 2);
    shoeYCtx.arc(210, ly, 4, 0, Math.PI * 2);
    shoeYCtx.fill();
  }
  const sneakerYellow = finalizeTexture(shoeYC, aniso, 1, 1);

  // 10. Heritage Olive-Waxed Canvas & Espresso Saddle-Leather Duffel Bag Texture (512x512)
  // Lathe rotZ(+PI/2) mapping: x=128 is TOP (+Y), x=256 is OUTER CAMERA-FACING BACK (-Z), x=384 is BOTTOM (-Y)
  const [dufC, dufCtx] = makeCanvas(512, 512);
  const dufBase = dufCtx.createLinearGradient(0, 0, 512, 0);
  dufBase.addColorStop(0, '#363d2f');
  dufBase.addColorStop(0.25, '#434b3a');
  dufBase.addColorStop(0.5, '#48513f');
  dufBase.addColorStop(0.75, '#2b3025');
  dufBase.addColorStop(1, '#363d2f');
  dufCtx.fillStyle = dufBase;
  dufCtx.fillRect(0, 0, 512, 512);

  // Fine waxed ballistic canvas cross-hatch weave
  for (let i = 0; i < 512; i += 4) {
    dufCtx.fillStyle = i % 8 === 0 ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.06)';
    dufCtx.fillRect(i, 0, 1, 512);
    dufCtx.fillRect(0, i, 512, 1);
  }
  // Subtle waxed patina & seam shading
  const dufVignette = dufCtx.createLinearGradient(0, 0, 0, 512);
  dufVignette.addColorStop(0, 'rgba(18,16,14,0.45)');
  dufVignette.addColorStop(0.14, 'rgba(0,0,0,0.0)');
  dufVignette.addColorStop(0.86, 'rgba(0,0,0,0.0)');
  dufVignette.addColorStop(1, 'rgba(18,16,14,0.45)');
  dufCtx.fillStyle = dufVignette;
  dufCtx.fillRect(0, 0, 512, 512);

  // Outer contrast saddle-leather end trim cuffs
  dufCtx.fillStyle = '#241e19';
  dufCtx.fillRect(0, 0, 512, 42);
  dufCtx.fillRect(0, 470, 512, 42);
  dufCtx.setLineDash([7, 4]);
  dufCtx.strokeStyle = '#9b7b48';
  dufCtx.lineWidth = 2.5;
  dufCtx.beginPath();
  dufCtx.moveTo(0, 46);
  dufCtx.lineTo(512, 46);
  dufCtx.moveTo(0, 466);
  dufCtx.lineTo(512, 466);
  dufCtx.stroke();
  dufCtx.setLineDash([]);

  // Outer-facing structured zippered utility pocket (centered on x=256 camera-facing face)
  dufCtx.fillStyle = '#394032';
  dufCtx.fillRect(202, 114, 108, 284);
  dufCtx.strokeStyle = '#22261e';
  dufCtx.lineWidth = 4;
  dufCtx.strokeRect(202, 114, 108, 284);
  dufCtx.setLineDash([6, 4]);
  dufCtx.strokeStyle = '#a3824d';
  dufCtx.lineWidth = 2;
  dufCtx.strokeRect(208, 120, 96, 272);
  dufCtx.setLineDash([]);
  // Brass exterior pocket zip strip along upper edge of pocket (x=218)
  dufCtx.fillStyle = '#1c1814';
  dufCtx.fillRect(216, 134, 10, 244);
  dufCtx.fillStyle = '#c89e47';
  for (let zy = 140; zy < 374; zy += 7) {
    dufCtx.fillRect(219, zy, 4, 4);
  }

  // Twin wraparound saddle-leather cinch bands (y=138..168 and y=344..374) with tan topstitching
  for (const by of [138, 344]) {
    dufCtx.fillStyle = '#26201a';
    dufCtx.fillRect(0, by, 512, 30);
    dufCtx.setLineDash([6, 3]);
    dufCtx.strokeStyle = '#9c7c48';
    dufCtx.lineWidth = 2;
    dufCtx.beginPath();
    dufCtx.moveTo(0, by + 5);
    dufCtx.lineTo(512, by + 5);
    dufCtx.moveTo(0, by + 25);
    dufCtx.lineTo(512, by + 25);
    dufCtx.stroke();
    dufCtx.setLineDash([]);
  }

  // Main top horizontal brass zipper track & leather welt (x=128 = TOP +Y)
  dufCtx.fillStyle = '#1e1915';
  dufCtx.fillRect(114, 24, 28, 464);
  dufCtx.fillStyle = '#d4a84c';
  for (let zy = 32; zy < 480; zy += 6) {
    dufCtx.fillRect(124, zy, 8, 3);
  }
  const duffel = finalizeTexture(dufC, aniso, 1, 1);

  // 10b. Duffel Canvas, Stitching, Zipper & Leather Grain Bump Map
  const [dufBC, dufBCtx] = makeCanvas(512, 512);
  dufBCtx.fillStyle = '#808080';
  dufBCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 512; i += 4) {
    dufBCtx.fillStyle = i % 8 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    dufBCtx.fillRect(i, 0, 1, 512);
    dufBCtx.fillRect(0, i, 512, 1);
  }
  dufBCtx.fillStyle = '#9e9e9e';
  dufBCtx.fillRect(202, 114, 108, 284);
  dufBCtx.strokeStyle = '#3c3c3c';
  dufBCtx.lineWidth = 5;
  dufBCtx.strokeRect(202, 114, 108, 284);
  for (const by of [138, 344]) {
    dufBCtx.fillStyle = '#b4b4b4';
    dufBCtx.fillRect(0, by, 512, 30);
  }
  dufBCtx.fillStyle = '#c8c8c8';
  for (let zy = 32; zy < 480; zy += 6) {
    dufBCtx.fillRect(123, zy, 10, 3);
  }
  const duffelBump = finalizeBumpTexture(dufBC, aniso);

  // 10c. Stitched Pebbled Leather Belt Texture
  const [beltC, beltCtx] = makeCanvas(256, 64);
  beltCtx.fillStyle = '#1b1613';
  beltCtx.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 900; i++) {
    const x = (i * 37) % 256;
    const y = (i * 19) % 64;
    beltCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.14)';
    beltCtx.fillRect(x, y, 3, 2);
  }
  beltCtx.setLineDash([6, 3]);
  beltCtx.strokeStyle = '#5c4632';
  beltCtx.lineWidth = 2;
  beltCtx.beginPath();
  beltCtx.moveTo(0, 10);
  beltCtx.lineTo(256, 10);
  beltCtx.moveTo(0, 54);
  beltCtx.lineTo(256, 54);
  beltCtx.stroke();
  beltCtx.setLineDash([]);
  const beltTex = finalizeTexture(beltC, aniso, 2, 1);

  // 11. Backwards Green Cap Back Emblem Texture
  const [capC, capCtx] = makeCanvas(128, 128);
  capCtx.fillStyle = '#193d2d';
  capCtx.fillRect(0, 0, 128, 128);
  capCtx.fillStyle = '#e7e2c8';
  capCtx.fillRect(46, 34, 36, 42);
  capCtx.fillStyle = '#193d2d';
  capCtx.fillRect(54, 42, 20, 26);
  capCtx.fillStyle = '#d9b13b';
  capCtx.fillRect(50, 86, 28, 8);
  const capBack = finalizeTexture(capC, aniso, 1, 1);

  // 12. Cylindrical Wrap Head Texture (tapered temples, crisp cornrow nape & goatee)
  const [headC, headCtx] = makeCanvas(512, 256);
  const skinGrad = headCtx.createLinearGradient(0, 0, 0, 256);
  skinGrad.addColorStop(0, '#784a31');
  skinGrad.addColorStop(0.3, '#88563a');
  skinGrad.addColorStop(0.75, '#804f35');
  skinGrad.addColorStop(1, '#683e28');
  headCtx.fillStyle = skinGrad;
  headCtx.fillRect(0, 0, 512, 256);

  // Hair base (top, sides, back)
  headCtx.fillStyle = '#171311';
  headCtx.fillRect(0, 0, 512, 66);
  headCtx.fillRect(0, 62, 148, 108);
  headCtx.fillRect(364, 62, 148, 108);

  // Clean cornrow parting lines on nape/sides
  for (let bx = 8; bx < 146; bx += 16) {
    headCtx.fillStyle = '#6f432b';
    headCtx.fillRect(bx, 114, 3, 56);
    headCtx.fillStyle = '#0e0b0a';
    headCtx.fillRect(bx + 4, 58, 8, 114);
  }
  for (let bx = 366; bx < 506; bx += 16) {
    headCtx.fillStyle = '#6f432b';
    headCtx.fillRect(bx, 114, 3, 56);
    headCtx.fillStyle = '#0e0b0a';
    headCtx.fillRect(bx + 4, 58, 8, 114);
  }

  // Sideburns & crisp edge-up hairline
  headCtx.fillStyle = '#171311';
  headCtx.fillRect(146, 62, 16, 82);
  headCtx.fillRect(350, 62, 16, 82);
  headCtx.fillRect(162, 0, 188, 64);

  // Brow shading
  headCtx.fillStyle = 'rgba(42, 21, 11, 0.25)';
  headCtx.fillRect(202, 86, 108, 7);

  // Determined CJ Eyebrows
  headCtx.fillStyle = '#15110f';
  headCtx.beginPath();
  headCtx.moveTo(192, 98);
  headCtx.lineTo(240, 106);
  headCtx.lineTo(238, 114);
  headCtx.lineTo(190, 107);
  headCtx.closePath();
  headCtx.fill();

  headCtx.beginPath();
  headCtx.moveTo(320, 98);
  headCtx.lineTo(272, 106);
  headCtx.lineTo(274, 114);
  headCtx.lineTo(322, 107);
  headCtx.closePath();
  headCtx.fill();

  // Eyes
  for (const ex of [216, 296]) {
    headCtx.fillStyle = '#e5dfd6';
    headCtx.beginPath();
    headCtx.ellipse(ex, 124, 15, 7.5, 0, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.fillStyle = '#241710';
    headCtx.beginPath();
    headCtx.arc(ex, 124, 6.2, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.fillStyle = '#0d0908';
    headCtx.beginPath();
    headCtx.arc(ex, 124, 3.1, 0, Math.PI * 2);
    headCtx.fill();

    headCtx.strokeStyle = '#361e13';
    headCtx.lineWidth = 2.6;
    headCtx.beginPath();
    headCtx.moveTo(ex - 16, 120);
    headCtx.quadraticCurveTo(ex, 113, ex + 16, 120);
    headCtx.stroke();
  }

  // Nose shading & nostrils
  headCtx.fillStyle = 'rgba(54, 28, 16, 0.34)';
  headCtx.fillRect(244, 118, 24, 42);
  headCtx.fillStyle = '#3a1f12';
  headCtx.beginPath();
  headCtx.ellipse(246, 162, 4.5, 3, 0, 0, Math.PI * 2);
  headCtx.ellipse(266, 162, 4.5, 3, 0, 0, Math.PI * 2);
  headCtx.fill();

  // Mustache & goatee
  headCtx.fillStyle = 'rgba(22, 16, 13, 0.65)';
  headCtx.fillRect(228, 174, 56, 7);
  headCtx.fillRect(236, 206, 40, 32);

  // Lips
  headCtx.fillStyle = '#5a3223';
  headCtx.beginPath();
  headCtx.ellipse(256, 190, 20, 5.5, 0, 0, Math.PI * 2);
  headCtx.fill();
  headCtx.strokeStyle = '#321910';
  headCtx.lineWidth = 2;
  headCtx.beginPath();
  headCtx.moveTo(236, 190);
  headCtx.lineTo(276, 190);
  headCtx.stroke();

  const head = finalizeTexture(headC, aniso, 1, 1);
  head.wrapS = THREE.RepeatWrapping;
  head.wrapT = THREE.ClampToEdgeWrapping;

  // 13. Radial Soft Contact Shadow
  const [shadC, shadCtx] = makeCanvas(128, 128);
  const grad = shadCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  shadCtx.fillStyle = grad;
  shadCtx.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(shadC);
  contactShadow.colorSpace = THREE.SRGBColorSpace;
  contactShadow.needsUpdate = true;

  return {
    asphalt,
    concrete,
    grass,
    stucco,
    wood,
    brownTile,
    crate,
    blackDenim,
    pelvisDenim,
    denimBump,
    blackTank,
    abdomenTank,
    teeSleeve,
    sleeveBump,
    chestBump,
    abdomenBump,
    armBump,
    sneakerYellow,
    duffel,
    duffelBump,
    beltTex,
    capBack,
    head,
    contactShadow,
    dispose: () => {
      asphalt.dispose();
      concrete.dispose();
      grass.dispose();
      stucco.dispose();
      wood.dispose();
      brownTile.dispose();
      crate.dispose();
      blackDenim.dispose();
      pelvisDenim.dispose();
      denimBump.dispose();
      blackTank.dispose();
      abdomenTank.dispose();
      teeSleeve.dispose();
      sleeveBump.dispose();
      chestBump.dispose();
      abdomenBump.dispose();
      armBump.dispose();
      sneakerYellow.dispose();
      duffel.dispose();
      duffelBump.dispose();
      beltTex.dispose();
      capBack.dispose();
      head.dispose();
      contactShadow.dispose();
    },
  };
}
