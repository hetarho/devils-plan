/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-explicit-any -- three.js ships no types in this workspace (see ../cube-count/three.d.ts) */
import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PCFShadowMap,
  Plane,
  PlaneGeometry,
  Raycaster,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  GARDEN_COLORS,
  PARK_HEIGHT,
  PARK_WIDTH,
  parkCamera,
  parkCell,
  parkLabelFits,
  parkLabelWidth,
  tileFootprint,
} from './garden-model.ts';
import type { ParkFeature, ParkPlacement, Preview } from './garden-model.ts';
import type { ParkRenderer } from './garden-flat.ts';

// The lit 3D park of Garden (legacy garden-3d.js, ARCH-10): frame, stone squares, turf tiles with a bevel, trees and
// manholes. Loaded lazily by the Garden screen, so three.js comes down with this screen only. A placed tile drops in
// unless the visitor asked for reduced motion; nothing else in the scene moves.

const X = (x: number) => x - (PARK_WIDTH - 1) / 2;
const Z = (y: number) => y - (PARK_HEIGHT - 1) / 2;
const grass = [0x88b266, 0x769f58, 0x94b46f, 0x819e5d, 0x8ab563];
const stone = [0xaaa088, 0xa49981, 0xb0a68c, 0xbab098, 0xa89e89];
// A label is a square plane whose texture draws its words at 80 of 128 px; these are their sizes in squares.
const LABEL_PLANE = 0.36;
const LABEL_EM = (LABEL_PLANE * 80) / 128;
const DISC = 0.255;
const material = (color: unknown, options: Record<string, unknown> = {}) =>
  new MeshStandardMaterial({ color, roughness: 0.84, ...options });

function labelTexture(text: string, ink: string) {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 128;
  const ctx = stamp.getContext('2d');
  if (ctx) {
    ctx.font = '800 80px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;
    ctx.fillText(text, 64, 67);
  }
  const texture = new CanvasTexture(stamp);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function woodTexture() {
  const wood = document.createElement('canvas');
  wood.width = 512;
  wood.height = 160;
  const ctx = wood.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#746050';
    ctx.fillRect(0, 0, wood.width, wood.height);
    for (let y = 0; y < wood.height; y += 1) {
      const shade = 0.025 + (Math.sin(y * 37.21) + 1) * 0.08;
      ctx.strokeStyle = `rgba(${y % 3 ? '31,17,10' : '214,162,107'}, ${String(shade)})`;
      ctx.beginPath();
      for (let x = 0; x <= wood.width; x += 16)
        ctx.lineTo(x, y + Math.sin(x / 60 + y * 0.35) * 1.5);
      ctx.stroke();
    }
  }
  const texture = new CanvasTexture(wood);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(3, 2);
  return texture;
}

interface Cell {
  x: number;
  y: number;
  mark: string;
}

export function createGarden3D(canvas: HTMLCanvasElement): ParkRenderer {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const camera = new OrthographicCamera(-8, 8, 7, -7, 0.1, 90);
  const lighting = new DirectionalLight(0xffedcb, 2.45);
  lighting.position.set(-7, 15, 5);
  lighting.castShadow = true;
  lighting.shadow.mapSize.set(1024, 1024);
  Object.assign(lighting.shadow.camera, {
    left: -11,
    right: 11,
    top: 10,
    bottom: -10,
    near: 1,
    far: 35,
  });
  lighting.shadow.normalBias = 0.018;
  lighting.shadow.bias = -0.0001;
  scene.add(lighting, new HemisphereLight(0xe3e9dd, 0x6b593f, 1.75));

  const moveLayer = new Group();
  const placeLayer = new Group();
  const featuresLayer = new Group();
  const objects = new Set<{ dispose(): void }>();
  scene.add(moveLayer, placeLayer, featuresLayer);

  const mesh = (
    layer: any,
    geometry: any,
    finish: any,
    x: number,
    y: number,
    z: number,
    shadow = true,
  ) => {
    const part = new Mesh(geometry, finish);
    part.position.set(x, y, z);
    part.castShadow = shadow;
    part.receiveShadow = true;
    layer.add(part);
    return part;
  };
  const tracked = <T extends { dispose(): void }>(resource: T): T => {
    objects.add(resource);
    return resource;
  };
  const plank = tracked(woodTexture());
  const frameMat = tracked(material(0xc6a38a, { map: plank }));
  const warmFrame = tracked(material(0x4e3c32, { map: plank }));
  const darkFrame = tracked(material(0x31261e));
  mesh(scene, tracked(new RoundedBoxGeometry(13.2, 0.5, 11.2, 3, 0.16)), darkFrame, 0, -0.6, 0);
  mesh(scene, tracked(new RoundedBoxGeometry(13.05, 0.29, 11.05, 3, 0.12)), warmFrame, 0, -0.28, 0);
  mesh(scene, tracked(new RoundedBoxGeometry(12.86, 0.12, 10.86, 3, 0.055)), frameMat, 0, -0.1, 0);
  const parkMat = stone.map((color) => tracked(material(color)));
  const parkSquare = tracked(new BoxGeometry(0.978, 0.13, 0.978));
  for (let y = 0; y < PARK_HEIGHT; y += 1) {
    for (let x = 0; x < PARK_WIDTH; x += 1) {
      if (parkCell(x, y)) {
        mesh(
          scene,
          parkSquare,
          parkMat[(x * 7 + y * 13 + x * y) % stone.length],
          X(x),
          -0.07,
          Z(y),
          false,
        );
      }
    }
  }

  let dead = false;
  let frame = 0;
  let animation: { piece: any; start: number } | undefined;
  const turf = tracked(
    new TextureLoader().load('/assets/garden/turf.png', () => {
      if (!dead) draw();
    }),
  );
  turf.colorSpace = SRGBColorSpace;
  turf.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const grassTops = grass.map((color) => tracked(material(color, { map: turf })));
  const turfSides = GARDEN_COLORS.map((color) =>
    tracked(material(new Color(color).multiplyScalar(0.62))),
  );
  const edgeFinishes = GARDEN_COLORS.map((color) => tracked(material(color)));
  const square = tracked(new BoxGeometry(1.003, 0.18, 1.003));
  const top = tracked(new PlaneGeometry(1.003, 1.003));
  const stripX = tracked(new BoxGeometry(0.036, 0.025, 1.007));
  const stripZ = tracked(new BoxGeometry(1.007, 0.025, 0.036));
  const hitSquare = tracked(new BoxGeometry(0.89, 0.035, 0.89));
  const allowed = tracked(material(0x96d763, { transparent: true, opacity: 0.9 }));
  const invalid = tracked(
    material(0xf35846, { transparent: true, opacity: 0.75, depthTest: false }),
  );
  const baseHit = tracked(
    material(0xb6dd7d, { transparent: true, opacity: 0.54, depthWrite: false }),
  );
  const markerGeometry = tracked(new CylinderGeometry(DISC, 0.27, 0.055, 28));
  const markerInk = tracked(new PlaneGeometry(LABEL_PLANE, LABEL_PLANE));
  const coverGeometry = tracked(new CylinderGeometry(0.32, 0.34, 0.065, 26));
  const grate = tracked(new BoxGeometry(0.032, 0.012, 0.25));
  const trunk = tracked(new CylinderGeometry(0.056, 0.08, 0.51, 7));
  const leaves = tracked(new IcosahedronGeometry(0.32, 0));
  const trunkMat = tracked(material(0x6e4a2d));
  const leafColors = [0x3b633c, 0x487b46, 0x648c46, 0x4d7034].map((color) =>
    tracked(material(color, { flatShading: true })),
  );
  const coverMat = {
    plus: tracked(material(0x4d7864, { metalness: 0.5 })),
    minus: tracked(material(0x9b5443, { metalness: 0.5 })),
  };
  const trim = tracked(material(0xbdb19b, { metalness: 0.62 }));
  const markings = new Map<string, any>();

  function number(layer: any, text: string, x: number, y: number, z: number, ink: string) {
    const key = text + ink;
    if (!markings.has(key)) {
      const map = tracked(labelTexture(text, ink));
      markings.set(
        key,
        tracked(
          material(0xffffff, {
            map,
            transparent: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
          }),
        ),
      );
    }
    const label = mesh(layer, markerInk, markings.get(key), x, y, z, false);
    label.rotation.x = -Math.PI / 2;
    label.userData.label = text;
    fit(label);
  }

  // Words on the park keep 12px on the screen from the camera's own scale (DESIGN-21): a label grows as the park
  // shrinks, stretched in depth against the tilt, and the disc under a tile's number grows to hold it. A square with
  // no room for the words shows the disc alone.
  let view = { cell: 1, tilt: 1 };
  function fit(part: any) {
    const { label, holds } = part.userData as { label?: string; holds?: string };
    if (label !== undefined) {
      const em = Math.max(LABEL_EM, 12 / view.cell);
      part.visible = parkLabelFits(label, view.cell);
      part.scale.set(em / LABEL_EM, em / LABEL_EM / view.tilt, 1);
    }
    if (holds !== undefined) {
      const width = parkLabelFits(holds, view.cell) ? parkLabelWidth(holds, view.cell) : 0;
      const grow = Math.max(1, width / (2 * DISC));
      part.scale.set(grow, 1, grow);
    }
  }

  function landscape(
    features: readonly { x: number; y: number; kind: string }[],
    layer: any = featuresLayer,
  ) {
    for (const { x, y, kind } of features) {
      const px = X(x);
      const pz = Z(y);
      if (kind === 'tree') {
        mesh(layer, coverGeometry, darkFrame, px, 0.026, pz).scale.set(0.72, 1, 0.72);
        mesh(layer, trunk, trunkMat, px, 0.29, pz);
        const crowns = [
          [0, 0.62, 0, 1],
          [-0.19, 0.5, 0.03, 0.82],
          [0.16, 0.48, 0.11, 0.86],
          [0.05, 0.79, -0.06, 0.73],
        ] as const;
        for (const [index, [dx, height, dz, scale]] of crowns.entries()) {
          const crown = mesh(layer, leaves, leafColors[index], px + dx, height, pz + dz);
          crown.scale.setScalar(scale);
          crown.rotation.y = (x + y * 3 + index) * 0.43;
        }
      } else {
        const cover = kind === 'plus' ? coverMat.plus : coverMat.minus;
        mesh(layer, coverGeometry, trim, px, 0.018, pz);
        mesh(layer, markerGeometry, cover, px, 0.054, pz);
        for (const side of [-1, 1]) mesh(layer, grate, trim, px + side * 0.167, 0.084, pz);
        number(layer, kind === 'plus' ? '+' : '−', px, 0.091, pz, '#f7edda');
      }
    }
  }

  function buildTile(
    layer: any,
    cells: Cell[],
    color: number,
    value: number | string,
    floating = false,
  ) {
    const turfCells = cells.filter((cell) => cell.mark !== 'o');
    const occupied = new Set(turfCells.map(({ x, y }) => `${String(x)},${String(y)}`));
    for (const { x, y, mark } of turfCells) {
      const px = X(x);
      const pz = Z(y);
      mesh(layer, square, turfSides[color % turfSides.length], px, 0.09, pz, !floating);
      mesh(
        layer,
        top,
        grassTops[Math.abs(x * 7 + y * 3 + color) % grass.length],
        px,
        0.184,
        pz,
        false,
      ).rotation.x = -Math.PI / 2;
      for (const [dx, dy] of [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ] as const) {
        if (!occupied.has(`${String(x + dx)},${String(y + dy)}`)) {
          mesh(
            layer,
            dx ? stripX : stripZ,
            edgeFinishes[color % edgeFinishes.length],
            px + dx * 0.474,
            0.177,
            pz + dy * 0.474,
            false,
          );
        }
      }
      if (mark === '@') {
        const disc = mesh(
          layer,
          markerGeometry,
          edgeFinishes[color % edgeFinishes.length],
          px,
          0.187,
          pz,
          false,
        );
        disc.userData.holds = String(value);
        fit(disc);
        number(layer, String(value), px, 0.217, pz, '#292619');
      }
    }
  }

  let flat = false;
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const aspect = width / height;
    const { span, cell, tilt } = parkCamera(width, height, flat);
    view = { cell, tilt };
    scene.traverse(fit);
    camera.left = -span * aspect;
    camera.right = span * aspect;
    camera.bottom = -span;
    camera.top = span;
    camera.position.set(0, 17, flat ? 0.01 : 11.4);
    camera.lookAt(0, -0.16, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    renderer.setSize(width, height, false);
    draw();
  }

  function draw() {
    if (!dead && !frame) frame = requestAnimationFrame(paint);
  }

  function paint(now: number) {
    frame = 0;
    if (dead) return;
    if (animation) {
      const progress = Math.max(0, Math.min(1, (now - animation.start) / 340));
      animation.piece.position.y = (1 - progress) ** 2 * 0.8;
      if (progress === 1) animation = undefined;
      else draw();
    }
    renderer.render(scene, camera);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  const screen = new Vector2();
  const pointer = new Raycaster();
  const ground = new Plane(new Vector3(0, 1, 0), 0);
  const contact = new Vector3();
  let placed = 0;
  let installed = 0;
  return {
    pick(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      if (
        clientX < rect.left ||
        clientX >= rect.right ||
        clientY < rect.top ||
        clientY >= rect.bottom
      ) {
        return null;
      }
      screen.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -(((clientY - rect.top) / rect.height) * 2 - 1),
      );
      pointer.setFromCamera(screen, camera);
      if (!pointer.ray.intersectPlane(ground, contact)) return null;
      const x = Math.floor(Number(contact.x) + PARK_WIDTH / 2);
      const y = Math.floor(Number(contact.z) + PARK_HEIGHT / 2);
      return x < 0 || y < 0 || x >= PARK_WIDTH || y >= PARK_HEIGHT ? null : { x, y };
    },
    setBoard(features: readonly ParkFeature[], placements: readonly ParkPlacement[]) {
      if (installed < features.length) {
        landscape(features.slice(installed));
        installed = features.length;
      }
      for (const piece of placements.slice(placed)) {
        const layer = new Group();
        const cells = tileFootprint(piece.tile, piece.rotation, piece.trim).map((cell) => ({
          ...cell,
          x: cell.x + piece.x,
          y: cell.y + piece.y,
        }));
        buildTile(layer, cells, piece.color, piece.tile);
        placeLayer.add(layer);
        if (
          placed === placements.length - 1 &&
          !matchMedia('(prefers-reduced-motion: reduce)').matches
        ) {
          layer.position.y = 0.8;
          animation = { piece: layer, start: performance.now() };
        }
        placed += 1;
      }
      draw();
    },
    setPreview(preview: Preview | null, color: number | undefined, value: number | null) {
      moveLayer.clear();
      if (preview) {
        const floating = new Group();
        floating.position.y = 0.31;
        if (preview.valid) {
          if (preview.feature) {
            landscape([{ x: preview.x, y: preview.y, kind: preview.feature }], floating);
          } else buildTile(floating, preview.cells, color ?? 0, value ?? '', true);
          for (const cell of preview.cells) {
            if (cell.mark !== 'o')
              mesh(moveLayer, hitSquare, baseHit, X(cell.x), 0.029, Z(cell.y), false);
          }
        } else {
          for (const cell of preview.cells) {
            if (cell.blocked || cell.mark !== 'o') {
              const overlay = mesh(
                floating,
                hitSquare,
                cell.blocked ? invalid : allowed,
                X(cell.x),
                0.025,
                Z(cell.y),
                false,
              );
              if (cell.blocked) overlay.renderOrder = 6;
            }
          }
        }
        moveLayer.add(floating);
      }
      draw();
    },
    toggleAngle() {
      flat = !flat;
      resize();
      return flat;
    },
    destroy() {
      dead = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      for (const resource of objects) resource.dispose();
      renderer.dispose();
    },
  };
}
