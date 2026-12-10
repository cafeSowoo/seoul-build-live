"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { Dict } from "@/lib/i18n";
import type { Project } from "@/lib/supabase";

// 3D night skyline of Gangnam, seen from above in a quarter view.
// One building per project; its height (between MIN_H and MAX_H) shows the commit count.

const EVENT_NAME = "Supabase Builder Day Seoul";
const EVENT_DATE = "2026.12.10";

// Wide views: a long 3-row plate. Squarish views (phones, the desktop left column): a near-square 5-row plate.
const layoutFor = (w: number, h: number) => (w / h < 1.6 ? { rows: 5, minCols: 6 } : { rows: 3, minCols: 10 });
const CELL = 3; // block size (world units)
const PAD = 1.2; // margin around the blocks on the plate top
const INSET = 1.6; // how much the plate narrows toward the top (frustum)
const PLATE_H = 2.4;

// Rough facade colours around Teheran-ro / Yeoksam (glass curtain walls, steel, stone).
const FACADES = [
  "#1d3557", // deep blue glass
  "#34536e", // blue-grey glass
  "#2a6670", // teal glass
  "#8d99a6", // silver steel
  "#2e3440", // charcoal
  "#a8957a", // warm stone
  "#6e5b45", // bronze glass
  "#c3c9d1", // pale panel
];

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const rand = (seed: number) => {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// Height shows the commit count, but always between MIN_H and MAX_H:
// it rises quickly for the first commits and levels off at FULL_AT commits.
const MIN_H = 1.6;
const MAX_H = 14;
const FULL_AT = 60;
const floorsToHeight = (f: number) =>
  MIN_H + (MAX_H - MIN_H) * Math.min(1, Math.log1p(Math.max(0, f)) / Math.log1p(FULL_AT));
// Window rows follow the building's height, not the commit count.
const storeys = (f: number) => Math.max(2, Math.round(floorsToHeight(f) / 0.7));

type Hover = { x: number; y: number; w: number; p: Project } | null;

type Building = {
  mesh: THREE.Mesh;
  side: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  beacon: THREE.Mesh;
  floors: number;
  height: number;
  target: number;
  flash: number;
  baseGlow: number;
};

function windowTextures(seed: number, floors: number, color: string, lit: number) {
  const rows = Math.max(1, floors);
  const cols = 4;
  const cw = 16;
  const ch = rows > 64 ? Math.max(4, Math.floor(1024 / rows)) : 16;
  const make = () => {
    const c = document.createElement("canvas");
    c.width = cols * cw;
    c.height = rows * ch;
    return c;
  };
  const a = make();
  const e = make();
  const ca = a.getContext("2d")!;
  const ce = e.getContext("2d")!;
  ca.fillStyle = color;
  ca.fillRect(0, 0, a.width, a.height);
  ce.fillStyle = "#000";
  ce.fillRect(0, 0, e.width, e.height);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = rand(seed ^ (r * 7919 + c * 104729));
      const x = c * cw + 3;
      const y = r * ch + ch * 0.2;
      const w = cw - 6;
      const h = Math.max(2, ch * 0.6);
      if (v < lit) {
        const col = v < lit * 0.7 ? "#ffd27a" : "#e6f1ff";
        ca.fillStyle = col;
        ce.fillStyle = col;
        ca.fillRect(x, y, w, h);
        ce.fillRect(x, y, w, h);
      } else {
        ca.fillStyle = "rgba(5,10,20,0.6)";
        ca.fillRect(x, y, w, h);
      }
    }
  }
  const map = new THREE.CanvasTexture(a);
  const emissive = new THREE.CanvasTexture(e);
  map.colorSpace = THREE.SRGBColorSpace;
  emissive.colorSpace = THREE.SRGBColorSpace;
  return { map, emissive };
}

// Truncated box: groups 0 = top, 1 = front (text), 2 = other sides.
function plateGeometry(L: number, D: number, H: number, inset: number) {
  const l = L / 2;
  const d = D / 2;
  const tl = l - inset;
  const td = d - inset;
  const b0 = [-l, 0, d], b1 = [l, 0, d], b2 = [l, 0, -d], b3 = [-l, 0, -d];
  const t0 = [-tl, H, td], t1 = [tl, H, td], t2 = [tl, H, -td], t3 = [-tl, H, -td];
  const pos: number[] = [];
  const uv: number[] = [];
  const g = new THREE.BufferGeometry();
  const quad = (p: number[][], u: number[][]) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      pos.push(...p[i]);
      uv.push(...u[i]);
    }
  };
  const full = [[0, 0], [1, 0], [1, 1], [0, 1]];
  // top: u along x, v along -z
  quad([t0, t1, t2, t3], full);
  g.addGroup(0, 6, 0);
  // front (+z)
  const fu = (x: number) => (x + l) / L;
  quad([b0, b1, t1, t0], [[0, 0], [1, 0], [fu(tl), 1], [fu(-tl), 1]]);
  g.addGroup(6, 6, 1);
  quad([b1, b2, t2, t1], full);
  quad([b2, b3, t3, t2], full);
  quad([b3, b0, t0, t3], full);
  quad([b0, b3, b2, b1], full);
  g.addGroup(12, 24, 2);
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function topTexture(cols: number, ROWS: number) {
  const ppu = 40;
  const l = cols * CELL + PAD * 2;
  const d = ROWS * CELL + PAD * 2;
  const c = document.createElement("canvas");
  c.width = Math.min(4096, Math.round(l * ppu));
  c.height = Math.round(d * ppu * (c.width / (l * ppu)));
  const s = c.width / l;
  const x = c.getContext("2d")!;
  x.fillStyle = "#05080f";
  x.fillRect(0, 0, c.width, c.height);
  // city blocks
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < ROWS; j++) {
      x.fillStyle = "#0b111d";
      x.fillRect((PAD + i * CELL + 0.25) * s, (PAD + j * CELL + 0.25) * s, (CELL - 0.5) * s, (CELL - 0.5) * s);
    }
  }
  // roads: amber street lights along every road, brighter main boulevard (Teheran-ro)
  x.lineCap = "round";
  const road = (x0: number, y0: number, x1: number, y1: number, main: boolean) => {
    x.strokeStyle = main ? "rgba(255,190,110,0.55)" : "rgba(255,180,100,0.28)";
    x.lineWidth = (main ? 0.16 : 0.08) * s;
    x.shadowColor = "#ffb35c";
    x.shadowBlur = main ? 14 : 8;
    x.beginPath();
    x.moveTo(x0 * s, y0 * s);
    x.lineTo(x1 * s, y1 * s);
    x.stroke();
  };
  for (let j = 0; j <= ROWS; j++) {
    const y = PAD + j * CELL;
    const mid = Math.floor(ROWS / 2);
    road(PAD * 0.4, y, l - PAD * 0.4, y, j === mid || j === mid + 1);
  }
  for (let i = 0; i <= cols; i++) {
    const xx = PAD + i * CELL;
    road(xx, PAD * 0.4, xx, d - PAD * 0.4, false);
  }
  // street lamps
  x.shadowBlur = 10;
  x.fillStyle = "#ffd9a0";
  for (let j = 0; j <= ROWS; j++) {
    for (let k = PAD; k < l - PAD; k += 0.75) {
      x.beginPath();
      x.arc(k * s, (PAD + j * CELL) * s, 0.05 * s, 0, Math.PI * 2);
      x.fill();
    }
  }
  x.shadowBlur = 0;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function frontTexture(L: number, slant: number, stacked: boolean) {
  const c = document.createElement("canvas");
  c.width = 2048;
  c.height = Math.max(96, Math.round((2048 * slant) / L));
  const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, "#0c1628");
  g.addColorStop(1, "#05080f");
  x.fillStyle = g;
  x.fillRect(0, 0, c.width, c.height);
  // glowing top edge
  x.fillStyle = "rgba(94,234,212,0.55)";
  x.fillRect(0, 0, c.width, Math.max(2, c.height * 0.025));

  if (stacked) {
    // short front face (phones): name on the first line, date under it
    let size = c.height * 0.36;
    const f = (px: number) => `700 ${px}px Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif`;
    x.font = f(size);
    while (x.measureText(EVENT_NAME).width > c.width * 0.9 && size > 10) {
      size -= 2;
      x.font = f(size);
    }
    x.textBaseline = "middle";
    x.textAlign = "center";
    x.shadowBlur = size * 0.5;
    x.shadowColor = "#3ecf8e";
    x.fillStyle = "#eafff5";
    x.fillText(EVENT_NAME, c.width / 2, c.height * 0.36);
    x.font = f(size * 0.8);
    x.shadowColor = "#ffb35c";
    x.fillStyle = "#fff0cc";
    x.fillText(EVENT_DATE, c.width / 2, c.height * 0.76);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }
  let size = c.height * 0.44;
  const font = (px: number) => `700 ${px}px Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif`;
  x.font = font(size);
  const margin = c.width * 0.05;
  const fit = () => x.measureText(EVENT_NAME).width + x.measureText(EVENT_DATE).width + margin * 3;
  while (fit() > c.width && size > 10) {
    size -= 2;
    x.font = font(size);
  }
  x.textBaseline = "middle";
  const y = c.height * 0.56;
  x.shadowBlur = size * 0.5;
  x.shadowColor = "#3ecf8e";
  x.fillStyle = "#eafff5";
  x.textAlign = "left";
  x.fillText(EVENT_NAME, margin, y);
  x.shadowColor = "#ffb35c";
  x.fillStyle = "#fff0cc";
  x.textAlign = "right";
  x.fillText(EVENT_DATE, c.width - margin, y);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

type World = {
  sync: (projects: Project[]) => void;
  highlight: (id: string | null) => void;
  dispose: () => void;
};

function createWorld(
  host: HTMLDivElement,
  onHover: (h: Hover) => void,
  onPick: (id: string) => void,
): World {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  host.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#03050b");
  scene.fog = new THREE.FogExp2("#03050b", 0.006);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 500);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.enableZoom = false; // keep page scroll working
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = 1.25;

  scene.add(new THREE.HemisphereLight("#5470b8", "#0a0d18", 1.6));
  const fill = new THREE.DirectionalLight("#c9d6ff", 1.1);
  fill.position.set(30, 35, 45);
  scene.add(fill);
  const moon = new THREE.DirectionalLight("#9fb6ff", 1.4);
  moon.position.set(-20, 40, -10);
  scene.add(moon);
  const warm = new THREE.DirectionalLight("#ffb46b", 0.25);
  warm.position.set(20, 10, 30);
  scene.add(warm);

  const grid = new THREE.GridHelper(400, 80, "#0f2240", "#0a1830");
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.6;
  scene.add(grid);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.45, 0.55);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const box = new THREE.BoxGeometry(1, 1, 1);
  const beaconGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const beaconMat = new THREE.MeshBasicMaterial({ color: "#ff3b3b" });

  const city = new THREE.Group();
  scene.add(city);
  let plate: THREE.Group | null = null;
  let filler: THREE.Group | null = null;
  let cars: { pts: THREE.Points; list: { axis: 0 | 1; at: number; pos: number; v: number; min: number; max: number }[] } | null = null;
  let cols = 0;
  let ROWS = 3;
  let last: Project[] | null = null;
  let hi: string | null = null;
  // light beam over the highlighted building
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 1, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: "#3ecf8e", transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  beam.visible = false;
  scene.add(beam);
  const viewLayout = () => layoutFor(host.clientWidth || 800, host.clientHeight || 380);
  let plateL = 0;
  let maxH = 4;
  const buildings = new Map<string, Building>();
  const pickables: THREE.Mesh[] = [];

  const cellCenter = (i: number) => {
    const col = Math.floor(i / ROWS);
    const row = i % ROWS;
    const l = cols * CELL + PAD * 2;
    const d = ROWS * CELL + PAD * 2;
    return { x: -l / 2 + PAD + (col + 0.5) * CELL, z: -d / 2 + PAD + (row + 0.5) * CELL };
  };

  const disposeGroup = (g: THREE.Object3D) => {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && m.geometry !== box && m.geometry !== beaconGeo) m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        if (mat === beaconMat) continue;
        for (const k of ["map", "emissiveMap"] as const) (mat as THREE.MeshStandardMaterial)[k]?.dispose();
        mat.dispose();
      }
    });
    g.removeFromParent();
  };

  const buildPlate = () => {
    if (plate) disposeGroup(plate);
    const l = cols * CELL + PAD * 2;
    const d = ROWS * CELL + PAD * 2;
    const L = l + INSET * 2;
    const D = d + INSET * 2;
    plateL = L;
    const top = topTexture(cols, ROWS);
    const front = frontTexture(L, Math.hypot(PLATE_H, INSET), ROWS > 3);
    const mats = [
      new THREE.MeshStandardMaterial({ map: top, emissiveMap: top, emissive: "#ffffff", emissiveIntensity: 1, roughness: 0.9 }),
      new THREE.MeshStandardMaterial({ map: front, emissiveMap: front, emissive: "#ffffff", emissiveIntensity: 0.9, roughness: 0.6 }),
      new THREE.MeshStandardMaterial({ color: "#0a0f1c", roughness: 0.7, metalness: 0.3 }),
    ];
    const geo = plateGeometry(L, D, PLATE_H, INSET);
    plate = new THREE.Group();
    plate.add(new THREE.Mesh(geo, mats));
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: "#1f4b6e", transparent: true, opacity: 0.8 }),
    );
    plate.add(edges);
    scene.add(plate);

    // moving car lights on the roads
    if (cars) disposeGroup(cars.pts);
    const list: NonNullable<typeof cars>["list"] = [];
    const minX = -l / 2 + PAD * 0.5, maxX = l / 2 - PAD * 0.5;
    const minZ = -d / 2 + PAD * 0.5, maxZ = d / 2 - PAD * 0.5;
    for (let j = 0; j <= ROWS; j++) {
      const z = -d / 2 + PAD + j * CELL;
      const mid = Math.floor(ROWS / 2);
      const n = j === mid || j === mid + 1 ? 10 : 4;
      for (let k = 0; k < n; k++) {
        const dir = k % 2 ? 1 : -1;
        list.push({ axis: 0, at: z + dir * 0.1, pos: minX + Math.random() * (maxX - minX), v: dir * (1.2 + Math.random()), min: minX, max: maxX });
      }
    }
    for (let i = 0; i <= cols; i++) {
      const x = -l / 2 + PAD + i * CELL;
      const dir = i % 2 ? 1 : -1;
      list.push({ axis: 1, at: x, pos: minZ + Math.random() * (maxZ - minZ), v: dir * (0.6 + Math.random() * 0.6), min: minZ, max: maxZ });
    }
    const posArr = new Float32Array(list.length * 3);
    const colArr = new Float32Array(list.length * 3);
    list.forEach((c, i) => {
      const col = new THREE.Color(c.v > 0 ? "#fff6e0" : "#ff4d4d");
      colArr.set([col.r, col.g, col.b], i * 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
    g.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
    const pts = new THREE.Points(
      g,
      new THREE.PointsMaterial({ size: 0.28, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    scene.add(pts);
    cars = { pts, list };
  };

  const makeBuilding = (p: Project): Building => {
    const seed = hash(p.id);
    const side = new THREE.MeshStandardMaterial({ emissive: "#ffffff", roughness: 0.45, metalness: 0.1 });
    const roof = new THREE.MeshStandardMaterial({
      color: new THREE.Color(FACADES[seed % FACADES.length]).multiplyScalar(0.75),
      roughness: 0.8,
    });
    const mesh = new THREE.Mesh(box, [side, side, roof, roof, side, side]);
    const fp = 1.9 + (seed % 4) * 0.15;
    mesh.scale.set(fp, 0.01, fp);
    mesh.userData.project = p;
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.visible = false;
    city.add(mesh, beacon);
    pickables.push(mesh);
    return { mesh, side, roof, beacon, floors: -1, height: 0.01, target: 0, flash: 0, baseGlow: 1 };
  };

  const paintBuilding = (b: Building, p: Project) => {
    const seed = hash(p.id);
    const color = FACADES[seed % FACADES.length];
    const lit = p.discovered ? 0.18 : 0.62;
    b.side.map?.dispose();
    b.side.emissiveMap?.dispose();
    const { map, emissive } = windowTextures(seed, storeys(p.floors), color, lit);
    b.side.map = map;
    b.side.emissiveMap = emissive;
    b.baseGlow = p.discovered ? 0.45 : 1.25;
    b.side.needsUpdate = true;
  };

  const buildFiller = (taken: number) => {
    if (filler) disposeGroup(filler);
    filler = new THREE.Group();
    for (let i = taken; i < cols * ROWS; i++) {
      const c = cellCenter(i);
      const seed = hash(`filler-${i}`);
      const floors = 1 + (seed % 3);
      const { map, emissive } = windowTextures(seed, floors, "#1a2130", 0.12);
      const side = new THREE.MeshStandardMaterial({ map, emissiveMap: emissive, emissive: "#ffffff", emissiveIntensity: 0.35, roughness: 0.6 });
      const roof = new THREE.MeshStandardMaterial({ color: "#10151f", roughness: 0.9 });
      const m = new THREE.Mesh(box, [side, side, roof, roof, side, side]);
      const fp = 1.4 + (seed % 3) * 0.2;
      const h = 0.25 + floors * 0.3;
      m.scale.set(fp, h, fp);
      m.position.set(c.x, PLATE_H + h / 2, c.z);
      filler.add(m);
    }
    scene.add(filler);
  };

  const fit = () => {
    const w = host.clientWidth || 800;
    const h = host.clientHeight || 380;
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloom.resolution.set(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distW = (plateL * (ROWS > 3 ? 0.62 : 0.36)) / (half * camera.aspect);
    const distH = (maxH + PLATE_H + 6) / half;
    const dist = Math.max(distW, distH * 0.7, 18);
    const target = new THREE.Vector3(0, PLATE_H + Math.min(maxH, 12) * 0.2, 0);
    const dir = new THREE.Vector3(0.32, 0.62, 1).normalize();
    camera.position.copy(target).addScaledVector(dir, dist);
    controls.target.copy(target);
    controls.update();
  };

  const sync = (projects: Project[]) => {
    last = projects;
    const lay = viewLayout();
    const nextCols = Math.max(lay.minCols, Math.ceil(projects.length / lay.rows));
    const layoutChanged = nextCols !== cols || lay.rows !== ROWS;
    cols = nextCols;
    ROWS = lay.rows;
    if (layoutChanged) buildPlate();

    const ids = new Set(projects.map((p) => p.id));
    for (const [id, b] of buildings) {
      if (!ids.has(id)) {
        pickables.splice(pickables.indexOf(b.mesh), 1);
        b.side.map?.dispose();
        b.side.emissiveMap?.dispose();
        b.side.dispose();
        b.roof.dispose();
        b.mesh.removeFromParent();
        b.beacon.removeFromParent();
        buildings.delete(id);
      }
    }
    const prevMaxH = maxH;
    maxH = 4;
    projects.forEach((p, i) => {
      let b = buildings.get(p.id);
      if (!b) {
        b = makeBuilding(p);
        buildings.set(p.id, b);
      }
      if (b.floors !== p.floors) {
        if (b.floors >= 0 && p.floors > b.floors) b.flash = 1;
        b.floors = p.floors;
        paintBuilding(b, p);
      }
      b.mesh.userData.project = p;
      b.target = floorsToHeight(p.floors);
      maxH = Math.max(maxH, b.target);
      const c = cellCenter(i);
      b.mesh.position.x = c.x;
      b.mesh.position.z = c.z;
      b.beacon.position.set(c.x, 0, c.z);
    });
    buildFiller(projects.length);
    // Re-frame when the tallest building changes too: the first fit runs before any project has loaded.
    if (layoutChanged || Math.abs(maxH - prevMaxH) > 0.01) fit();
  };

  // hover + click
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hovered: Project | null = null;
  const pick = (ev: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(pickables, false)[0];
    hovered = hit ? (hit.object.userData.project as Project) : null;
    renderer.domElement.style.cursor = hovered ? "pointer" : "grab";
    onHover(hovered ? { x: ev.clientX - r.left, y: ev.clientY - r.top, w: r.width, p: hovered } : null);
  };
  // Pick on down and up too: touch taps (and clicks without a prior move) fire no pointermove.
  let downAt = 0;
  let downX = 0;
  let downY = 0;
  const onDown = (ev: PointerEvent) => {
    downAt = performance.now();
    downX = ev.clientX;
    downY = ev.clientY;
    pick(ev);
  };
  const onUp = (ev: PointerEvent) => {
    if (performance.now() - downAt > 400) return;
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 6) return;
    pick(ev);
    if (hovered) onPick(hovered.id);
  };
  const onLeave = () => {
    hovered = null;
    onHover(null);
  };
  renderer.domElement.addEventListener("pointermove", pick);
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointerup", onUp);
  renderer.domElement.addEventListener("pointerleave", onLeave);

  const ro = new ResizeObserver(() => {
    // crossing the phone breakpoint (e.g. rotating) rebuilds the plate with the other layout
    if (last && viewLayout().rows !== ROWS) sync(last);
    else fit();
  });
  ro.observe(host);

  const clock = new THREE.Clock();
  let raf = 0;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    beam.visible = false;
    for (const [id, b] of buildings) {
      b.height += (b.target - b.height) * Math.min(1, dt * 4);
      b.mesh.scale.y = b.height;
      b.mesh.position.y = PLATE_H + b.height / 2;
      b.flash = Math.max(0, b.flash - dt / 2.5);
      // while one building is highlighted it glows and pulses, the others dim
      const focus = hi && buildings.has(hi) ? (id === hi ? 2.4 + 0.5 * Math.sin(t * 6) : 0.3) : 1;
      b.side.emissiveIntensity = b.baseGlow * (1 + b.flash * 2) * focus;
      if (id === hi) {
        const len = 9;
        beam.visible = true;
        beam.scale.set(1, len, 1);
        beam.position.set(b.mesh.position.x, PLATE_H + b.height + len / 2, b.mesh.position.z);
      }
      const tall = b.target >= 9;
      b.beacon.visible = tall && Math.sin(t * 3 + b.mesh.position.x) > 0.2;
      b.beacon.position.y = PLATE_H + b.height + 0.15;
    }
    if (cars) {
      const arr = cars.pts.geometry.getAttribute("position") as THREE.BufferAttribute;
      cars.list.forEach((c, i) => {
        c.pos += c.v * dt;
        if (c.pos > c.max) c.pos = c.min;
        if (c.pos < c.min) c.pos = c.max;
        if (c.axis === 0) arr.setXYZ(i, c.pos, PLATE_H + 0.06, c.at);
        else arr.setXYZ(i, c.at, PLATE_H + 0.06, c.pos);
      });
      arr.needsUpdate = true;
    }
    controls.update();
    composer.render();
  };
  loop();

  return {
    sync,
    highlight: (id) => {
      hi = id;
    },
    dispose: () => {
      beam.geometry.dispose();
      (beam.material as THREE.Material).dispose();
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      for (const b of buildings.values()) {
        b.side.map?.dispose();
        b.side.emissiveMap?.dispose();
        b.side.dispose();
        b.roof.dispose();
      }
      if (plate) disposeGroup(plate);
      if (filler) disposeGroup(filler);
      if (cars) disposeGroup(cars.pts);
      box.dispose();
      beaconGeo.dispose();
      beaconMat.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

// Stable left-to-right order (first registered on the left) so buildings never jump around.
export default function Skyline({
  projects,
  t,
  onSelect,
  highlightId = null,
  className = "",
}: {
  projects: Project[];
  t: Dict;
  onSelect: (id: string) => void;
  highlightId?: string | null;
  className?: string;
}) {
  const ordered = useMemo(
    () => [...projects].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    [projects],
  );
  const totalFloors = useMemo(() => projects.reduce((a, p) => a + p.floors, 0), [projects]);

  const host = useRef<HTMLDivElement>(null);
  const world = useRef<World | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const selectRef = useRef(onSelect);
  useEffect(() => {
    selectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (!host.current) return;
    const w = createWorld(host.current, setHover, (id) => selectRef.current(id));
    world.current = w;
    return () => {
      w.dispose();
      world.current = null;
    };
  }, []);

  useEffect(() => {
    world.current?.sync(ordered);
  }, [ordered]);

  useEffect(() => {
    world.current?.highlight(highlightId);
  }, [highlightId]);

  return (
    <section className={`relative mb-6 overflow-hidden rounded-2xl border border-white/10 bg-[#03050b] lg:mb-3 ${className}`}>
      <div className="flex items-baseline justify-between px-4 pt-3 text-xs font-semibold tracking-widest text-slate-400">
        <span>{t.skylineTitle}</span>
        <span className="text-amber-300">
          🧱 {totalFloors} {t.floorsTotal}
        </span>
      </div>
      <div className="relative h-[440px] sm:h-[380px] lg:h-[min(52vh,540px)]">
        <div ref={host} className="absolute inset-0" />
        {ordered.length === 0 && (
          <p className="pointer-events-none absolute inset-x-0 top-6 text-center text-sm text-slate-400">
            {t.skylineEmpty}
          </p>
        )}
        {hover && (
          <div
            className="pointer-events-none absolute z-10 rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 text-xs text-slate-200 shadow-lg"
            style={{ left: Math.min(hover.x + 14, hover.w - 220), top: Math.max(hover.y - 60, 4) }}
          >
            <div className="font-bold text-white">
              {hover.p.discovered ? "🗳️ " : ""}
              {hover.p.name}
            </div>
            <div className="text-slate-400">{hover.p.maker}</div>
            <div className="text-amber-300">
              {hover.p.floors} {t.commits}
            </div>
          </div>
        )}
      </div>
      <p className="px-4 py-2 text-xs text-slate-500">{t.skylineHint}</p>
    </section>
  );
}
