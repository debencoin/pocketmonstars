// God Particle: a living network of light (thousands of glowing violet and pink filaments around a white-hot spine) with one
// blazing particle at its heart, quarks circling it. It floats and drifts, turning slowly; the filaments breathe; the heart flares
// when it casts and swells into a white star while a blast charges. window.PMParticle, same drawing contract as the other rigs.
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const MODELS = { godparticle: { glb: 'godparticle', c1: 0xb050ff, c2: 0xff6ad8, core: 0xfff0ff, k: 1.38 } };
const BASE = './godparticle/', SIZE = 420, H = 1.7;
const inst = {};
let renderer = null, camera = null, view = null, glowTex = null;

function getRenderer() {
  if (renderer) return renderer;
  renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: true });
  renderer.setSize(SIZE, SIZE); renderer.setClearColor(0, 0); renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
  camera = new T.PerspectiveCamera(36, 1, 0.1, 50); camera.position.set(0, 2.4, 7.6); camera.lookAt(0, 1.5, 0); camera.updateMatrixWorld(true);
  const proj = y => { const v = new T.Vector3(0, y, 0).project(camera); return (1 - v.y) / 2 * SIZE; };
  view = { feet: proj(0), head: proj(H) };
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  glowTex = new T.CanvasTexture(c);
  return renderer;
}
const spr = (col, op, s = 1) => { const m = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: col, transparent: true, opacity: op, blending: T.AdditiveBlending, depthWrite: false })); m.scale.setScalar(s); return m; };

function build(name, gltf) {
  const cfg = MODELS[name], scene = new T.Scene(), root = new T.Group(), body = new T.Group();
  scene.add(root); root.add(body); body.add(gltf.scene);
  gltf.scene.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(gltf.scene, true), size = box.getSize(new T.Vector3()), ctr = box.getCenter(new T.Vector3()), k = H * cfg.k / Math.max(size.y, 1e-6);
  gltf.scene.scale.multiplyScalar(k); gltf.scene.position.set(-ctr.x * k, -box.min.y * k, -ctr.z * k);
  const mats = [];
  gltf.scene.traverse(o => { if (!o.isMesh) return; o.frustumCulled = false; o.material = o.material.clone(); const m = o.material;
    if (m.emissive) { mats.push({ m, base: m.emissiveIntensity || 1, hot: /White|Hot pink/i.test(m.name) }); }
    m.toneMapped = true; });
  scene.add(new T.HemisphereLight(0xffffff, 0x200030, 0.8));
  const coreY = H * cfg.k * 0.52;
  const halo = spr(cfg.c1, 0.12, 5.2); halo.position.set(0, coreY, -0.6); halo.scale.set(3.6, 5.4, 1); body.add(halo);
  const core = spr(cfg.core, 1, 0.55); core.position.set(0, coreY, 0.3); body.add(core);
  const coreGlow = spr(cfg.c2, 0.45, 1.4); coreGlow.position.copy(core.position); body.add(coreGlow);
  const light = new T.PointLight(cfg.c2, 2, 3); light.position.copy(core.position); body.add(light);
  const quarks = Array.from({ length: 6 }, (_, i) => { const q = spr(i % 3 === 0 ? 0xffffff : i % 3 === 1 ? cfg.c2 : 0x7ad8ff, 0.95, 0.14); body.add(q); return q; });
  const motes = Array.from({ length: 40 }, (_, i) => { const m = spr(i % 2 ? cfg.c1 : cfg.c2, 0, 0.08); m.userData = { a: Math.random() * 6.283, r: 0.5 + Math.random() * 1.3, y: Math.random() * H * cfg.k, sp: 0.3 + Math.random() }; root.add(m); return m; });
  const shade = new T.Mesh(new T.CircleGeometry(0.8, 40), new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false })); shade.rotation.x = -Math.PI / 2; shade.position.y = 0.005; root.add(shade);
  return { name, cfg, scene, root, body, mats, halo, core, coreGlow, light, quarks, motes, shade, coreY, last: 0, spin: 0, ready: true };
}

const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
function load(name) {
  if (inst[name]) return inst[name];
  const r = inst[name] = { ready: false };
  loader.loadAsync(BASE + MODELS[name].glb + '.glb').then(g => { getRenderer(); Object.assign(r, build(name, g)); }).catch(e => console.warn('god particle load failed', e));
  return r;
}

function pose(R, f, o, nowS, dt) {
  const faint = o.faint > 0 || f.hp <= 0, cg = f.cg || 0, cast = f.ck && f.ct < 0.75 ? 1 - f.ct / 0.75 : 0, run = f.mv || f.ds;
  R.spin += dt * (0.35 + cg * 2 + cast * 1.5 + (f.ds ? 2 : 0));
  const lean = (f.fx || 0) * (run ? 0.12 : 0.03);
  R.root.rotation.set(0, R.spin, 0);
  R.body.rotation.set(run ? 0.08 : 0, 0, -lean + Math.sin(nowS * 0.9) * 0.025);
  const alt = faint ? 0 : 0.25 + Math.sin(nowS * 1.6) * 0.06 + (f.ds ? 0.1 : 0);
  const sc = faint ? Math.max(0.05, 1 - (o.faint || 1) * 0.9) : 1 + Math.sin(nowS * 2.2) * 0.012 + (f.hu > 0 ? -0.03 : 0);
  R.body.position.y = alt; R.body.scale.set(sc, sc, sc);
  const breathe = 0.85 + Math.sin(nowS * 2.6) * 0.15, flick = f.hu > 0 ? 0.6 + Math.random() * 0.6 : 1;
  for (const m of R.mats) m.m.emissiveIntensity = m.base * 0.75 * breathe * flick * (m.hot ? 1 + cg * 1.2 + cast * 0.9 : 1 + cg * 0.3);
  const cs = 0.32 + cg * 1.1 + cast * 0.4 + Math.sin(nowS * 7) * 0.04;
  R.core.scale.setScalar(cs); R.coreGlow.scale.setScalar(cs * 2.6); R.coreGlow.material.opacity = 0.4 + cg * 0.4 + cast * 0.3;
  R.light.intensity = 2 + cg * 8 + cast * 6; R.halo.material.opacity = (0.1 + cg * 0.2 + cast * 0.15) * (faint ? 0.3 : 1);
  R.quarks.forEach((q, i) => { const a = nowS * (2.4 + i * 0.35) * (i % 2 ? 1 : -1) + i, r = 0.35 + (i % 3) * 0.13 + cg * 0.3, tilt = i * 0.9;
    q.position.set(Math.cos(a) * r, R.coreY + Math.sin(a) * r * Math.sin(tilt), Math.sin(a) * r * Math.cos(tilt) + 0.3); q.material.opacity = faint ? 0 : 0.95; });
  R.motes.forEach(m => { const u = m.userData, yy = (u.y + nowS * u.sp * 0.4) % (H * R.cfg.k), an = u.a + nowS * 0.5 * u.sp;
    m.position.set(Math.cos(an) * u.r, alt + yy, Math.sin(an) * u.r); const tw = Math.max(0, Math.sin(nowS * 4 * u.sp + u.a)); m.material.opacity = (faint ? 0.1 : 0.9) * tw; m.scale.setScalar(0.05 + tw * 0.07 + cg * 0.05); });
  R.shade.material.opacity = faint ? 0.08 : 0.22;
}

function draw(ctx, x, y, h, f, col, o = {}) {
  const R = inst[o.name]; if (!R?.ready) return false;
  const nowS = (o.now ?? performance.now()) / 1000, dt = R.last ? Math.min(0.1, Math.max(0, nowS - R.last)) : 0; R.last = nowS;
  pose(R, f, o, nowS, dt);
  const rd = getRenderer(); rd.render(R.scene, camera);
  const D = h * 1.25 * SIZE / (view.feet - view.head), s = D / SIZE;
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; if (o.faint) ctx.globalAlpha *= Math.max(0, 1 - o.faint * 0.6);
  ctx.drawImage(rd.domElement, x - D / 2, y - view.feet * s, D, D); ctx.restore();
  return true;
}
function snapshot(name, px = 512) {
  const R = inst[name]; if (!R?.ready) return null;
  pose(R, { fx: 1, hp: 1 }, {}, 1.0, 0); R.root.rotation.set(0, 0.4, 0);
  const rd = getRenderer(), cam = new T.PerspectiveCamera(32, 1, 0.1, 50); cam.position.set(0, 1.5, 7.2); cam.lookAt(0, 1.35, 0);
  rd.setSize(px, px); rd.render(R.scene, cam);
  const c = document.createElement('canvas'); c.width = c.height = px; c.getContext('2d').drawImage(rd.domElement, 0, 0); rd.setSize(SIZE, SIZE);
  return c;
}
window.PMParticle = { has: n => !!MODELS[n], ready: n => !!MODELS[n] && !!load(n).ready, draw, snapshot, colors: () => ({ c1: '#b050ff', c2: '#ff6ad8' }) };
