// Бөхийн Барилдаан: the 3D view (three.js). The simulation and the poses stay in game.js. This file reads each pose,
// a side-view skeleton (hip height, torso lean, head, arm and leg angles, whole-body roll), and turns it into a lit,
// shadowed wrestler in zodog, shuudag and gutal, on the Naadam ground: stands full of people, gers, tug standards, flags
// and mountains. game.js falls back to its pixel renderer when WebGL or three.js is missing.
(function () {
'use strict';
const D2R = Math.PI / 180, TAU = Math.PI * 2;

function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }

window.makeBokh3D = function (api) {
  const THREE = window.THREE;
  if (!THREE) return null;
  if (THREE.ColorManagement) THREE.ColorManagement.legacyMode = false; // hex colours are sRGB
  const { getPose, devee, CHARS, TEAM, RING, fwd } = api;
  const V3 = THREE.Vector3, UP = new V3(0, 1, 0);

  const glc = api.canvas;
  const R = new THREE.WebGLRenderer({ canvas: glc, antialias: true, powerPreference: 'high-performance' });
  R.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
  R.outputEncoding = THREE.sRGBEncoding;
  R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.08;

  function tex(w, h, draw, rep) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = R.capabilities.getMaxAnisotropy();
    if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); }
    return t;
  }
  const std = (color, o) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.8, metalness: 0 }, o));

  // ------------------------------------------------------------------ the scene: sky, light, ground
  const scene = new THREE.Scene();
  const HORIZON = new THREE.Color(0xd6ebf5);
  scene.fog = new THREE.Fog(HORIZON, 1400, 6200);
  const cam = new THREE.PerspectiveCamera(30, 16 / 9, 5, 12000);

  { // sky dome: deep blue overhead, pale at the horizon
    const g = new THREE.SphereGeometry(9000, 32, 16), col = [], top = new THREE.Color(0x3c8ee0), mid = new THREE.Color(0x8ccbf2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const h = Math.max(0, p.getY(i) / 9000), c = h < 0.12 ? HORIZON.clone().lerp(mid, h / 0.12) : mid.clone().lerp(top, Math.min(1, (h - 0.12) / 0.5));
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
  }
  const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x5f7f34, 0.62); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 1.75);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -260, right: 260, top: 260, bottom: -260, near: 10, far: 2600 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);
  const rim = new THREE.DirectionalLight(0xbfdcff, 0.9); scene.add(rim, rim.target); // edge light from behind the wrestlers
  const SUN_DIR = new V3(-0.45, 0.78, 0.42).normalize();

  const grassT = tex(512, 512, (g, w, h) => {
    const r = rng(3); g.fillStyle = '#5f9e36'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 14000; i++) {
      const x = r() * w, y = r() * h, l = r();
      g.fillStyle = l < 0.33 ? '#6fb043' : l < 0.66 ? '#558f2f' : '#7dbb4c';
      g.fillRect(x, y, 1 + r() * 2, 3 + r() * 5);
    }
  }, [60, 60]);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000), std(0xffffff, { map: grassT, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  // the wrestling ground: trampled grass, worn to earth in the middle where the bouts go on
  const ringT = tex(1024, 1024, (g, w, h) => {
    const r = rng(9), cx = w / 2;
    const gr = g.createRadialGradient(cx, cx, 0, cx, cx, cx);
    gr.addColorStop(0, '#b8a06a'); gr.addColorStop(0.28, '#a99a5e'); gr.addColorStop(0.5, '#8fa651'); gr.addColorStop(0.97, '#7aaf45'); gr.addColorStop(1, 'rgba(122,175,69,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * cx * 0.97, x = cx + Math.cos(a) * d, y = cx + Math.sin(a) * d;
      g.globalAlpha = 0.35; g.fillStyle = d < cx * 0.45 ? (r() < 0.5 ? '#c9b07a' : '#9a8650') : (r() < 0.5 ? '#9cc35c' : '#6c9c3a');
      g.fillRect(x, y, 1 + r() * 3, 1 + r() * 4);
    }
    g.globalAlpha = 1;
  });
  const ring = new THREE.Mesh(new THREE.CircleGeometry(RING + 40, 72), std(0xffffff, { map: ringT, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.4; ring.receiveShadow = true; scene.add(ring);
  const rope = new THREE.Mesh(new THREE.TorusGeometry(RING, 1.6, 6, 96), std(0xf4efe3, { roughness: 0.7 }));
  rope.rotation.x = Math.PI / 2; rope.position.y = 1.2; scene.add(rope);

  // ------------------------------------------------------------------ the Naadam ground around it
  const env = new THREE.Group(); scene.add(env);
  const r0 = rng(21);
  { // wooden stands all the way round, stepped, under a blue-and-white canopy
    const prof = [new THREE.Vector2(1040, 0)];
    for (let k = 0; k < 7; k++) { const rr = 1040 + k * 30, y = 14 + k * 16; prof.push(new THREE.Vector2(rr, y), new THREE.Vector2(rr + 30, y)); }
    prof.push(new THREE.Vector2(1250, 126), new THREE.Vector2(1250, 0));
    const woodT = tex(256, 64, (g, w, h) => { g.fillStyle = '#9a6a3a'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 8) { g.fillStyle = y % 16 ? '#8a5a30' : '#a97743'; g.fillRect(0, y, w, 6); } }, [60, 1]);
    const stands = new THREE.Mesh(new THREE.LatheGeometry(prof, 120), std(0xffffff, { map: woodT, side: THREE.DoubleSide }));
    stands.receiveShadow = true; env.add(stands);
    const stripeT = tex(512, 32, (g, w, h) => { for (let x = 0; x < w; x += 32) { g.fillStyle = (x / 32) % 2 ? '#ffffff' : '#2b62c9'; g.fillRect(x, 0, 32, h); } }, [24, 1]);
    const canopy = new THREE.Mesh(new THREE.LatheGeometry([new THREE.Vector2(1010, 214), new THREE.Vector2(1280, 250)], 120),
      std(0xffffff, { map: stripeT, side: THREE.DoubleSide, roughness: 0.9 }));
    env.add(canopy);
    const valance = new THREE.Mesh(new THREE.CylinderGeometry(1010, 1010, 14, 120, 1, true), std(0x2b62c9, { side: THREE.DoubleSide }));
    valance.position.y = 207; env.add(valance);
    const poleG = new THREE.CylinderGeometry(2.5, 2.5, 214, 6), poles = new THREE.InstancedMesh(poleG, std(0x6b4220), 60), m = new THREE.Matrix4();
    for (let i = 0; i < 60; i++) { const a = i / 60 * TAU; m.makeTranslation(Math.cos(a) * 1015, 107, Math.sin(a) * 1015); poles.setMatrixAt(i, m); }
    env.add(poles);
  }
  // the crowd in deel: one instanced body and head each, all colours at once
  const DEELS = [0x3f76db, 0xe14b3d, 0x2ea35f, 0x9466e0, 0xf06ca8, 0xe9a91f, 0x1fa3a3, 0x8a5a33, 0xf2eee4, 0x2d2a33];
  const crowd = [];
  for (let k = 0; k < 7; k++) {
    const rr = 1055 + k * 30, y = 14 + k * 16, n = Math.floor(TAU * rr / 19);
    for (let i = 0; i < n; i++) if (r0() < 0.86) crowd.push({ a: (i + r0() * 0.6) / n * TAU, r: rr + r0() * 6, y, ph: r0() * TAU, h: 0.85 + r0() * 0.3 });
  }
  const bodyM = new THREE.InstancedMesh(new THREE.CylinderGeometry(5.5, 8, 26, 7), std(0xffffff, { roughness: 0.9 }), crowd.length);
  const headM = new THREE.InstancedMesh(new THREE.SphereGeometry(5, 8, 6), std(0xe0b08a, { roughness: 0.7 }), crowd.length);
  const hatM = new THREE.InstancedMesh(new THREE.ConeGeometry(5.6, 7, 7), std(0x24307a), crowd.length);
  { const c = new THREE.Color(); crowd.forEach((p, i) => { c.set(DEELS[(r0() * DEELS.length) | 0]); bodyM.setColorAt(i, c); hatM.setColorAt(i, c.set(r0() < 0.5 ? 0x24307a : 0xe14b3d)); }); }
  env.add(bodyM, headM, hatM);
  const IM = new THREE.Matrix4(), IQ = new THREE.Quaternion(), IS = new V3(), IP = new V3();
  function crowdStep(fr, cheer) {
    crowd.forEach((p, i) => {
      const j = Math.max(0, Math.sin(fr * (cheer ? 0.35 : 0.06) + p.ph)) * (cheer ? 9 : 1.2), x = Math.cos(p.a) * p.r, z = Math.sin(p.a) * p.r;
      IS.set(1, p.h, 1); IP.set(x, p.y + 13 * p.h + j, z); IM.compose(IP, IQ, IS); bodyM.setMatrixAt(i, IM);
      IS.set(1, 1, 1); IP.y += 18 * p.h; IM.compose(IP, IQ, IS); headM.setMatrixAt(i, IM);
      IP.y += 5; IM.compose(IP, IQ, IS); hatM.setMatrixAt(i, IM);
    });
    bodyM.instanceMatrix.needsUpdate = headM.instanceMatrix.needsUpdate = hatM.instanceMatrix.needsUpdate = true;
  }
  crowdStep(0, false);
  { // gers beyond the stands
    const felt = std(0xf4efe3, { roughness: 0.95 }), roof = std(0xe9e2d2, { roughness: 0.95 }), door = std(0xe14b3d), band = std(0x3f76db);
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * TAU + r0() * 0.2, rr = 1500 + r0() * 500, g = new THREE.Group(), s = 0.9 + r0() * 0.5;
      const wall = new THREE.Mesh(new THREE.CylinderGeometry(70, 70, 50, 24), felt); wall.position.y = 25;
      const top = new THREE.Mesh(new THREE.ConeGeometry(76, 40, 24), roof); top.position.y = 70;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(70.5, 70.5, 6, 24, 1, true), band); b.position.y = 42;
      const d = new THREE.Mesh(new THREE.BoxGeometry(24, 34, 4), door); d.position.set(0, 17, 70);
      g.add(wall, top, b, d); g.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr); g.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a)); g.scale.setScalar(s); // door to the ground
      env.add(g);
    }
  }
  { // green hills and the far blue mountains
    const hill = std(0x5f9a3a, { roughness: 1, flatShading: true }), mtn = std(0x8fa9c9, { roughness: 1, flatShading: true }), snow = std(0xf4f8fb, { roughness: 1, flatShading: true });
    for (let i = 0; i < 26; i++) {
      const a = i / 26 * TAU + r0() * 0.2, rr = 3000 + r0() * 600, m = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), hill);
      m.scale.set(500 + r0() * 400, 120 + r0() * 160, 400 + r0() * 300); m.position.set(Math.cos(a) * rr, -20, Math.sin(a) * rr); m.rotation.y = r0() * TAU; env.add(m);
    }
    for (let i = 0; i < 22; i++) {
      const a = i / 22 * TAU + r0() * 0.25, rr = 5600 + r0() * 1200, h = 700 + r0() * 900, br = 900 + r0() * 600, g = new THREE.ConeGeometry(br, h, 6 + (r0() * 3 | 0));
      const m = new THREE.Mesh(g, mtn); m.position.set(Math.cos(a) * rr, h / 2 - 40, Math.sin(a) * rr); m.rotation.y = r0() * TAU; env.add(m);
      if (h > 1200) { const c = new THREE.Mesh(new THREE.ConeGeometry(br * 0.25, h * 0.25, 6), snow); c.position.set(m.position.x, h - 40 - h * 0.12, m.position.z); env.add(c); }
    }
    const cloud = std(0xffffff, { roughness: 1, flatShading: true, fog: false, emissive: 0x9aa8b8, emissiveIntensity: 0.25 });
    for (let i = 0; i < 18; i++) {
      const a = r0() * TAU, rr = 3000 + r0() * 4000, g = new THREE.Group();
      for (let k = 0; k < 5; k++) { const p = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), cloud); p.scale.setScalar(120 + r0() * 140); p.position.set(k * 160 - 320, r0() * 60, r0() * 80); g.add(p); }
      g.position.set(Math.cos(a) * rr, 1500 + r0() * 900, Math.sin(a) * rr); g.rotation.y = r0() * TAU; g.scale.y = 0.55; env.add(g);
    }
  }
  // the nine white tug and the flags round the ground
  const flags = [];
  {
    const pole = std(0xc99257), gold = std(0xf2c14a, { metalness: 0.7, roughness: 0.3 }), white = std(0xffffff, { roughness: 0.95 });
    for (let i = 0; i < 9; i++) {
      const g = new THREE.Group();
      const p = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3, 200, 8), pole); p.position.y = 100;
      const t = new THREE.Mesh(new THREE.ConeGeometry(16, 46, 14), white); t.position.y = 176; t.rotation.x = Math.PI;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(4, 22, 6), gold); tip.position.y = 212;
      const disk = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 3, 14), gold); disk.position.y = 200;
      g.add(p, t, tip, disk); g.traverse(o => { o.castShadow = true; });
      g.position.set(-240 + i * 60, 0, -760); env.add(g); // behind the bouts, as seen at the start
    }
    const flagG = () => new THREE.PlaneGeometry(70, 40, 10, 2);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU + 0.2, g = new THREE.Group();
      const p = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.2, 230, 6), std(0xe8e2d4)); p.position.y = 115;
      const fg = flagG(), cols = [], c1 = new THREE.Color(i % 2 ? 0x2b62c9 : 0xd8352a), c2 = new THREE.Color(0xf7c646), pos = fg.attributes.position;
      for (let k = 0; k < pos.count; k++) { const y = pos.getY(k), c = Math.abs(y) < 6 && i % 2 === 0 ? c2 : c1; cols.push(c.r, c.g, c.b); }
      fg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); fg.translate(35, 0, 0);
      const f = new THREE.Mesh(fg, std(0xffffff, { vertexColors: true, side: THREE.DoubleSide, roughness: 0.9 })); f.position.y = 205;
      g.add(p, f); g.position.set(Math.cos(a) * 640, 0, Math.sin(a) * 640); env.add(g);
      flags.push({ g: fg, base: Float32Array.from(fg.attributes.position.array), ph: i });
    }
  }
  function flagStep(fr) {
    for (const f of flags) {
      const p = f.g.attributes.position, b = f.base;
      for (let k = 0; k < p.count; k++) { const x = b[k * 3]; p.setZ(k, Math.sin(x * 0.09 - fr * 0.12 + f.ph) * x * 0.12); }
      p.needsUpdate = true; f.g.computeVertexNormals();
    }
  }

  // ------------------------------------------------------------------ the wrestler
  const G = {
    sph: new THREE.SphereGeometry(1, 22, 16),
    hair: new THREE.SphereGeometry(1, 22, 12, 0, TAU, 0, Math.PI * 0.52),
    zBack: new THREE.SphereGeometry(1, 28, 18, Math.PI - 0.62, Math.PI + 1.24, 0, Math.PI * 0.74), // zodog: back and shoulders, chest bare
    zTrimA: new THREE.SphereGeometry(1, 4, 18, Math.PI - 0.64, 0.12, 0, Math.PI * 0.74),
    zTrimB: new THREE.SphereGeometry(1, 4, 18, TAU + 0.52, 0.12, 0, Math.PI * 0.74),
    zHem: new THREE.SphereGeometry(1, 28, 2, Math.PI - 0.62, Math.PI + 1.24, Math.PI * 0.7, Math.PI * 0.05),
    thigh: new THREE.CylinderGeometry(8.6, 12.4, 1, 16, 1, true), shin: new THREE.CylinderGeometry(7.2, 8.8, 1, 16, 1, true),
    upper: new THREE.CylinderGeometry(7.6, 9.4, 1, 14, 1, true), fore: new THREE.CylinderGeometry(6.2, 7.6, 1, 14, 1, true),
    neck: new THREE.CylinderGeometry(7.4, 9, 1, 14, 1, true),
    band: new THREE.CylinderGeometry(1, 1, 1, 16), cone: new THREE.ConeGeometry(1, 1, 18), brim: new THREE.CylinderGeometry(1, 1, 1, 22),
  };
  function makeRig() {
    const M = {
      skin: std(0xedbb93, { roughness: 0.46 }), z: std(0xe14b3d, { roughness: 0.55, side: THREE.DoubleSide }), sh: std(0xe14b3d, { roughness: 0.5 }),
      gold: std(0xf2c14a, { roughness: 0.3, metalness: 0.75 }), boot: std(0x5a3420, { roughness: 0.55 }), bootD: std(0x3a2012, { roughness: 0.6 }),
      red: std(0xd23c2f, { roughness: 0.6 }), navy: std(0x24307a, { roughness: 0.7 }), hair: std(0x17100b, { roughness: 0.85 }), eye: std(0x0d0a08, { roughness: 0.3 }),
    };
    const root = new THREE.Group(), mesh = (geo, mat, parent) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; (parent || root).add(m); return m; };
    const ell = (mat, parent, x, y, z, sx, sy, sz) => { const m = mesh(G.sph, mat, parent); m.position.set(x, y, z); m.scale.set(sx, sy, sz); return m; };
    const torso = new THREE.Group(), pelvis = new THREE.Group(), head = new THREE.Group(), hat = new THREE.Group();
    root.add(torso, pelvis, head); head.add(hat);
    // torso (local y runs up the spine from the hip, z forward): belly, chest, pecs, traps, the zodog over the back
    const belly = ell(M.skin, torso, 0, 22, 3, 18.5, 17, 15.5);
    ell(M.skin, torso, 0, 10, 0, 18, 14, 13);
    ell(M.skin, torso, 0, 39, 0, 21.5, 15.5, 14);
    ell(M.skin, torso, 0, 49, -3, 18, 7, 10);
    const zb = mesh(G.zBack, M.z, torso); zb.position.set(0, 41, -0.6); zb.scale.set(23.6, 21, 15.8);
    for (const g of [G.zTrimA, G.zTrimB, G.zHem]) { const t = mesh(g, M.gold, torso); t.position.copy(zb.position); t.scale.set(24.1, 21.4, 16.3); }
    const shoulder = [-1, 1].map(sd => ell(M.z, torso, sd * 19.5, 47, -1.5, 10.6, 10, 10.6));
    const neck = mesh(G.neck, M.skin, torso); neck.position.set(0, 55, -1); neck.scale.set(1, 12, 1);
    // shuudag
    ell(M.sh, pelvis, 0, -1, 1, 17.5, 10.5, 13.5);
    for (const sd of [-1, 1]) { const h = ell(M.sh, pelvis, sd * 9.5, -4, 1, 9.5, 8, 10); h.rotation.z = sd * 0.3; }
    // head (local y up through the crown, z to the face)
    ell(M.skin, head, 0, 9.5, 0, 10.6, 11.6, 11.2);
    ell(M.skin, head, 0, 4.2, 3, 8.4, 7.4, 8.6);
    const hr = mesh(G.hair, M.hair, head); hr.position.set(0, 9.8, -0.8); hr.scale.set(11.2, 11.6, 11.8); hr.rotation.x = -0.32;
    for (const sd of [-1, 1]) {
      ell(M.skin, head, sd * 10.4, 8, -0.5, 1.8, 3.4, 2.6);
      ell(M.eye, head, sd * 3.9, 10.4, 10.2, 1.4, 1.1, 0.8);
      const b = ell(M.hair, head, sd * 4.2, 12.8, 10, 3, 0.8, 1); b.rotation.z = -sd * 0.18;
    }
    ell(M.skin, head, 0, 7.4, 11.2, 2, 2.6, 2);
    // jangar malgai: navy brim turned up, red crown, gold knot
    const brim = mesh(G.brim, M.navy, hat); brim.position.set(0, 18.5, -0.5); brim.scale.set(14.6, 4, 14.6);
    const peak = ell(M.navy, hat, 0, 21.5, 10, 9, 6.5, 3); peak.rotation.x = -0.35; // the brim turns up to a peak in front
    const cr = mesh(G.cone, M.red, hat); cr.position.set(0, 31, -0.5); cr.scale.set(10.8, 21, 10.8);
    ell(M.gold, hat, 0, 42.5, -0.5, 3.6, 3.6, 3.6);
    // limbs: a tapered tube between two joints, a ball at each joint
    const arm = [-1, 1].map(() => ({
      up: mesh(G.upper, M.z), el: ell(M.z, root, 0, 0, 0, 7.6, 7.6, 7.6), fo: mesh(G.fore, M.z),
      cuff: mesh(G.band, M.gold), hand: ell(M.skin, root, 0, 0, 0, 6, 6.8, 6.4),
    }));
    const leg = [-1, 1].map(() => ({
      th: mesh(G.thigh, M.skin), kn: ell(M.skin, root, 0, 0, 0, 8.8, 8.8, 8.8), sh: mesh(G.shin, M.boot), top: mesh(G.band, M.boot),
      b1: mesh(G.band, M.gold), b2: mesh(G.band, M.red), foot: ell(M.boot, root, 0, 0, 0, 6.8, 5.4, 13), toe: mesh(G.cone, M.bootD), sole: mesh(G.band, M.bootD),
    }));
    return { root, torso, pelvis, head, hat, belly, shoulder, arm, leg, M, ci: -1, team: -1, hs: 0 };
  }
  const TMP = { a: new V3(), b: new V3(), d: new V3(), q: new THREE.Quaternion() };
  function tube(m, a, b, r) { // a tube from a to b; r scales its girth
    const d = TMP.d.subVectors(b, a), len = d.length();
    m.position.addVectors(a, b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(UP, len > 1e-4 ? d.multiplyScalar(1 / len) : UP);
    m.scale.set(r || 1, len, r || 1);
  }
  function band(m, a, b, t0, t1, rad) {
    TMP.a.lerpVectors(a, b, t0); TMP.b.lerpVectors(a, b, t1);
    tube(m, TMP.a, TMP.b, 1); m.scale.x = m.scale.z = rad;
  }
  function look(rig, ci, team) {
    if (rig.ci === ci && rig.team === team) return;
    rig.ci = ci; rig.team = team;
    const c = CHARS[ci], T = TEAM[team];
    rig.M.skin.color.set(c.skin).offsetHSL(0, 0.1, -0.13); // tanned a little: strong sun on pale skin reads as plastic
    rig.M.skin.emissive.copy(rig.M.skin.color).multiplyScalar(0.07); // warmth in the shadow side
    rig.M.z.color.set(T.z); rig.M.sh.color.set(T.z);
    const heft = 0.92 + (c.bal - 95) / 160; // the heavier the wrestler, the bigger the belly
    rig.belly.scale.set(18.5 * heft, 17, 15.5 * heft * heft);
  }
  const J = { hip: new V3(), sh: new V3(), el: new V3(), ha: new V3(), hj: new V3(), kn: new V3(), an: new V3(), ft: new V3() };
  /** Lays the rig out from a pose: the same skeleton the pixel renderer drew, given depth (left and right limbs). */
  function pose(rig, P, hat, glow, hs, flash) {
    const r = P.rot * D2R, cr = Math.cos(r), sr = Math.sin(r);
    const T = P.tr * D2R + r, ux = Math.sin(T), uy = Math.cos(T);
    const dirA = (a, out, l) => { const t = a * D2R - r; out.z += Math.sin(t) * l; out.y -= Math.cos(t) * l; return out; };
    J.hip.set(0, P.hy, 0);
    rig.pelvis.position.copy(J.hip); rig.pelvis.rotation.set(r, 0, 0);
    rig.torso.position.copy(J.hip); rig.torso.rotation.set(T, 0, 0);
    // head: on the neck, turned by its own angle; in the grip it goes over his shoulder, beside his head
    rig.hs += (hs - rig.hs) * 0.15;
    rig.head.position.set(rig.hs, P.hy + uy * 58, ux * 58);
    rig.head.rotation.set(T + P.hd * D2R, 0, -rig.hs * 0.02);
    rig.hat.visible = hat;
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, A = i ? P.aF : P.aB, L = i ? P.lF : P.lB, a = rig.arm[i], l = rig.leg[i];
      J.sh.set(sd * 19.5, P.hy + uy * 47, ux * 47);
      J.el.copy(J.sh); dirA(A[0], J.el, 30); J.el.x = sd * 22;
      J.ha.copy(J.el); dirA(A[1], J.ha, 28); J.ha.x = sd * 18;
      tube(a.up, J.sh, J.el); a.el.position.copy(J.el); tube(a.fo, J.el, J.ha);
      band(a.cuff, J.el, J.ha, 0.76, 0.9, 7.2); a.hand.position.copy(J.ha);
      J.hj.set(sd * 9.5, P.hy - 2 * cr, -2 * sr);
      J.kn.copy(J.hj); dirA(L[0], J.kn, 40); J.kn.x = sd * 11;
      J.an.copy(J.kn); dirA(L[1], J.an, 37); J.an.x = sd * 11.5;
      tube(l.th, J.hj, J.kn); l.kn.position.copy(J.kn); tube(l.sh, J.kn, J.an);
      band(l.top, J.kn, J.an, -0.02, 0.1, 9.4); band(l.b1, J.kn, J.an, 0.1, 0.18, 9.3); band(l.b2, J.kn, J.an, 0.18, 0.25, 9.1);
      // the gutal foot points where the body faces, rolled with it; the toe curls up
      // forward along the sole is (y −sin r, z cos r), up from it is (y cos r, z sin r)
      const at = (fw, up, o) => o.set(J.an.x, J.an.y - fw * sr + up * cr, J.an.z + fw * cr + up * sr);
      at(5, 4, J.ft); l.foot.position.copy(J.ft); l.foot.rotation.set(r, 0, 0);
      at(15, 6, l.toe.position); l.toe.rotation.set(Math.PI / 2 + r - 0.75, 0, 0); l.toe.scale.set(3.4, 9, 3.4);
      at(5, -0.6, l.sole.position); l.sole.rotation.set(Math.PI / 2 + r, 0, 0); l.sole.scale.set(6.9, 26, 1.4);
    }
    rig.M.skin.emissiveIntensity = flash ? 6 : 1; // the moment a мэх lands, he flashes
    rig.M.z.emissive.set(glow ? 0xffc43a : 0x000000); rig.M.z.emissiveIntensity = glow ? 0.22 + 0.12 * Math.sin(performance.now() / 120) : 0;
  }

  const rigs = [makeRig(), makeRig()];
  for (const g of rigs) scene.add(g.root);
  function place(rig, f) {
    const [fx, fz] = fwd(f), c = CHARS[f.ci];
    rig.root.position.set(f.x, f.y || 0, f.z);
    rig.root.rotation.set(0, Math.atan2(fx, fz), 0);
    rig.root.scale.setScalar(c.size);
  }

  // ------------------------------------------------------------------ effects: dust, sparks, the ring on a fall
  const soft = tex(64, 64, (g, w) => { const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); });
  const pool = [], parts = [];
  for (let i = 0; i < 180; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, transparent: true, depthWrite: false })); s.visible = false; scene.add(s); pool.push(s); }
  function emit(o) {
    const s = pool.find(p => !p.visible); if (!s) return;
    s.visible = true; s.material.color.set(o.col);
    const bl = o.add ? THREE.AdditiveBlending : THREE.NormalBlending;
    if (s.material.blending !== bl) { s.material.blending = bl; s.material.needsUpdate = true; }
    parts.push(Object.assign(o, { s }));
  }
  function dust(x, z, big) {
    const n = big ? 22 : 8;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = (big ? 2.6 : 1.4) * (0.4 + Math.random());
      emit({ x: x + Math.cos(a) * 14, y: 4 + Math.random() * 8, z: z + Math.sin(a) * 14, vx: Math.cos(a) * sp, vy: 0.4 + Math.random() * (big ? 1.4 : 0.7), vz: Math.sin(a) * sp,
        r: (big ? 18 : 12) * (0.6 + Math.random() * 0.6), gr: big ? 1.05 : 0.6, life: 44, max: 44, col: 0xd9c49a, al: 0.75 });
    }
  }
  function spark(x, y, z, col) {
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * TAU, b = (Math.random() - 0.3) * Math.PI, sp = 2.5 + Math.random() * 3;
      emit({ x, y, z, vx: Math.cos(a) * Math.cos(b) * sp, vy: Math.sin(b) * sp + 1, vz: Math.sin(a) * Math.cos(b) * sp, r: 5, gr: -0.2, life: 16, max: 16, col: col || 0xffe08a, al: 1, add: true });
    }
  }
  const rings = [];
  const ringGeo = new THREE.RingGeometry(0.8, 1, 48);
  function slamRing(x, z) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xfff1c8, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 2, z); scene.add(m); rings.push({ m, t: 0 });
  }
  function fxStep() {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life--; p.x += p.vx; p.y += p.vy; p.z += p.vz; p.vx *= 0.92; p.vz *= 0.92; p.vy = p.add ? p.vy - 0.25 : p.vy * 0.94; p.r = Math.max(0.5, p.r + p.gr);
      p.s.position.set(p.x, p.y, p.z); p.s.scale.setScalar(p.r); p.s.material.opacity = p.al * Math.min(1, p.life / p.max * 1.6);
      if (p.life <= 0) { p.s.visible = false; parts.splice(i, 1); }
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]; r.t++;
      r.m.scale.setScalar(20 + r.t * 9); r.m.material.opacity = Math.max(0, 1 - r.t / 22);
      if (r.t > 22) { scene.remove(r.m); r.m.material.dispose(); rings.splice(i, 1); }
    }
  }

  // ------------------------------------------------------------------ camera: side-on to the pair, like a fighting game
  const C = { mx: 0, mz: 0, d: 520, h: 110, ly: 82, orb: 0, init: false };
  const CP = new V3(), CL = new V3();
  function camera(s, shake, aspect, demo, replay) {
    const [a, b] = s.p, mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, dist = Math.hypot(a.x - b.x, a.z - b.z);
    let d = Math.max(430, Math.min(820, 330 + dist * 0.95)), h = 112, ly = 84, orb = 0;
    if (aspect < 1.4) d *= 1.4 / aspect; // a narrow screen backs the camera off
    if (s.phase === 'intro') { d += 40; h = 118; orb = Math.sin(s.pt * 0.012) * 0.7; } // the eagle dance, the camera circling
    if (s.phase === 'ko' && s.pt < 110) { d = 400; h = 70; ly = 54; orb = 0.42; } // the fall, close and low
    if (s.phase === 'over') { d = 470; h = 96; orb = -0.25; }
    if (demo) { d = 700; h = 150; ly = 90; }
    if (replay) { d = 480; h = 96; ly = 96; orb = 0.6 + Math.sin(fr * 0.01) * 0.15; } // low, close, from the side the 2D view never shows
    const k = C.init ? 0.08 : 1;
    C.mx += (mx - C.mx) * k; C.mz += (mz - C.mz) * k; C.d += (d - C.d) * k; C.h += (h - C.h) * k; C.ly += (ly - C.ly) * k; C.orb += (orb - C.orb) * (C.init ? 0.05 : 1);
    C.init = true;
    // the 2D game looks along (−sin ca, cos ca) with +x on the right; three.js is right-handed, so the camera stands on
    // that side looking back, which keeps player 1 on the left under his bar
    const ca = s.ca + C.orb, ax = -Math.sin(ca), az = Math.cos(ca);
    let cd = C.d; // never back into the stands
    for (let i = 0; i < 8 && Math.hypot(C.mx + ax * cd, C.mz + az * cd) > 990; i++) cd *= 0.9;
    CP.set(C.mx + ax * cd, C.h, C.mz + az * cd);
    if (shake) CP.add(TMP.a.set((Math.random() - 0.5) * shake * 2.4, (Math.random() - 0.5) * shake * 2.4, 0));
    CL.set(C.mx, C.ly, C.mz);
    cam.position.copy(CP); cam.lookAt(CL);
    // the sun's shadow box and the rim light follow the pair
    sun.position.copy(CL).addScaledVector(SUN_DIR, 1200); sun.target.position.copy(CL);
    rim.position.set(C.mx - ax * 600, 420, C.mz - az * 600); rim.target.position.copy(CL);
  }

  function resize() {
    const w = glc.clientWidth | 0, h = glc.clientHeight | 0;
    if (!w || !h) return 16 / 9;
    const pr = R.getPixelRatio();
    if (glc.width !== Math.floor(w * pr) || glc.height !== Math.floor(h * pr)) { R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
    return w / h;
  }

  let fr = 0;
  function render(s, FX, demo, replay) {
    fr++;
    const aspect = resize();
    for (let i = 0; i < 2; i++) {
      const f = s.p[i], o = s.p[1 - i], rig = rigs[i];
      look(rig, f.ci, i);
      place(rig, f);
      pose(rig, getPose(s, f, o), f.st === 'intro' || f.st === 'win', s.tie && s.adv === i, s.tie ? 10 : 0, f.hurt > 41);
    }
    if (fr % 2 === 0) crowdStep(fr, s.phase === 'ko' || s.phase === 'over');
    flagStep(fr);
    fxStep();
    camera(s, FX && !replay ? FX.shake : 0, aspect, demo, replay);
    R.render(scene, cam);
  }
  const PV = new V3();
  function screen(x, y, z, W, H) { PV.set(x, y, z).project(cam); return { x: (PV.x + 1) / 2 * W, y: (1 - PV.y) / 2 * H, ok: PV.z < 1 }; }

  // ------------------------------------------------------------------ the select-screen portraits
  let PR = null;
  function portrait(cvs, ci, team, t) {
    if (!PR) {
      const c = document.createElement('canvas'); c.width = 200; c.height = 210;
      const r = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true });
      r.outputEncoding = THREE.sRGBEncoding; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.1;
      const sc = new THREE.Scene(), rig = makeRig();
      sc.add(new THREE.HemisphereLight(0xcfe6ff, 0x5f7f34, 0.8));
      const l = new THREE.DirectionalLight(0xfff0d8, 2); l.position.set(-150, 260, 260); sc.add(l);
      const l2 = new THREE.DirectionalLight(0xbfdcff, 1.1); l2.position.set(120, 120, -260); sc.add(l2);
      sc.add(rig.root);
      const pc = new THREE.PerspectiveCamera(30, 200 / 210, 5, 3000); pc.position.set(150, 120, 330); pc.lookAt(0, 92, 0);
      PR = { c, r, sc, rig, pc };
    }
    look(PR.rig, ci, team);
    PR.rig.root.scale.setScalar(CHARS[ci].size);
    PR.rig.root.rotation.y = 0.5;
    pose(PR.rig, devee(t, ci * 2), true, false, 0);
    PR.r.render(PR.sc, PR.pc);
    const g = cvs.getContext('2d'); g.clearRect(0, 0, cvs.width, cvs.height); g.drawImage(PR.c, 0, 0, cvs.width, cvs.height);
  }

  const cut = () => { C.init = false; }; // the next frame jumps straight to the new shot
  return { cut, render, screen, dust, spark, slamRing, portrait, cam };
};
})();
