import {
  BoxGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, Group, HemisphereLight,
  IcosahedronGeometry, Mesh, MeshStandardMaterial, OrthographicCamera, PCFShadowMap, Plane,
  PlaneGeometry, Raycaster, RepeatWrapping, Scene, SRGBColorSpace, TextureLoader, Vector2, Vector3,
  WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "/vendor/RoundedBoxGeometry.js";
import { GARDEN_COLORS, PARK_HEIGHT, PARK_WIDTH, parkCell, tileFootprint } from "./garden-rules.js";

const X = x => x - (PARK_WIDTH - 1) / 2;
const Z = y => y - (PARK_HEIGHT - 1) / 2;
const grass = [0x88b266, 0x769f58, 0x94b46f, 0x819e5d, 0x8ab563];
const stone = [0xaaa088, 0xa49981, 0xb0a68c, 0xbab098, 0xa89e89];
const material = (color, options = {}) => new MeshStandardMaterial({ color, roughness: .84, ...options });

function labelTexture(text, ink) {
  const stamp = document.createElement("canvas");
  stamp.width = stamp.height = 128;
  const ctx = stamp.getContext("2d");
  ctx.font = "800 80px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = ink;
  ctx.fillText(text, 64, 67);
  const texture = new CanvasTexture(stamp);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function woodTexture() {
  const wood = document.createElement("canvas");
  wood.width = 512;
  wood.height = 160;
  const ctx = wood.getContext("2d");
  ctx.fillStyle = "#746050";
  ctx.fillRect(0, 0, wood.width, wood.height);
  for (let y = 0; y < wood.height; y += 1) {
    const shade = .025 + (Math.sin(y * 37.21) + 1) * .08;
    ctx.strokeStyle = `rgba(${y % 3 ? "31,17,10" : "214,162,107"}, ${shade})`;
    ctx.beginPath();
    for (let x = 0; x <= wood.width; x += 16) {
      ctx.lineTo(x, y + Math.sin(x / 60 + y * .35) * 1.5);
    }
    ctx.stroke();
  }
  const texture = new CanvasTexture(wood);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(3, 2);
  return texture;
}

export function createGarden3D(canvas) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const camera = new OrthographicCamera(-8, 8, 7, -7, .1, 90);
  const lighting = new DirectionalLight(0xffedcb, 2.45);
  lighting.position.set(-7, 15, 5);
  lighting.castShadow = true;
  lighting.shadow.mapSize.set(1024, 1024);
  Object.assign(lighting.shadow.camera, { left: -11, right: 11, top: 10, bottom: -10, near: 1, far: 35 });
  lighting.shadow.normalBias = .018;
  lighting.shadow.bias = -.0001;
  scene.add(lighting, new HemisphereLight(0xe3e9dd, 0x6b593f, 1.75));

  const moveLayer = new Group();
  const placeLayer = new Group();
  const featuresLayer = new Group();
  const objects = new Set();
  scene.add(moveLayer, placeLayer, featuresLayer);

  const mesh = (layer, geometry, finish, x, y, z, shadow = true) => {
    const part = new Mesh(geometry, finish);
    part.position.set(x, y, z);
    part.castShadow = shadow;
    part.receiveShadow = true;
    layer.add(part);
    return part;
  };
  const tracked = resource => { objects.add(resource); return resource; };
  const plank = tracked(woodTexture());
  const frameMat = tracked(material(0xc6a38a, { map: plank }));
  const warmFrame = tracked(material(0x4e3c32, { map: plank }));
  const darkFrame = tracked(material(0x31261e));
  mesh(scene, tracked(new RoundedBoxGeometry(13.2, .50, 11.2, 3, .16)), darkFrame, 0, -.60, 0);
  mesh(scene, tracked(new RoundedBoxGeometry(13.05, .29, 11.05, 3, .12)), warmFrame, 0, -.28, 0);
  mesh(scene, tracked(new RoundedBoxGeometry(12.86, .12, 10.86, 3, .055)), frameMat, 0, -.10, 0);
  const parkMat = stone.map(color => tracked(material(color)));
  const parkSquare = tracked(new BoxGeometry(.978, .13, .978));
  for (let y = 0; y < PARK_HEIGHT; y += 1) {
    for (let x = 0; x < PARK_WIDTH; x += 1) {
      if (parkCell(x, y)) mesh(scene, parkSquare, parkMat[(x * 7 + y * 13 + x * y) % stone.length], X(x), -.07, Z(y), false);
    }
  }

  let dead = false;
  let frame = 0;
  let animation;
  const turf = tracked(new TextureLoader().load("/assets/garden/turf.png", () => {
    if (!dead) draw();
  }));
  turf.colorSpace = SRGBColorSpace;
  turf.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const grassTops = grass.map(color => tracked(material(color, { map: turf })));
  const turfSides = GARDEN_COLORS.map(color => tracked(material(new Color(color).multiplyScalar(.62))));
  const edgeFinishes = GARDEN_COLORS.map(color => tracked(material(color)));
  const square = tracked(new BoxGeometry(1.003, .18, 1.003));
  const top = tracked(new PlaneGeometry(1.003, 1.003));
  const stripX = tracked(new BoxGeometry(.036, .025, 1.007));
  const stripZ = tracked(new BoxGeometry(1.007, .025, .036));
  const hitSquare = tracked(new BoxGeometry(.89, .035, .89));
  const allowed = tracked(material(0x96d763, { transparent: true, opacity: .9 }));
  const invalid = tracked(material(0xf35846, { transparent: true, opacity: .75, depthTest: false }));
  const baseHit = tracked(material(0xb6dd7d, { transparent: true, opacity: .54, depthWrite: false }));
  const markerGeometry = tracked(new CylinderGeometry(.255, .27, .055, 28));
  const markerInk = tracked(new PlaneGeometry(.36, .36));
  const coverGeometry = tracked(new CylinderGeometry(.32, .34, .065, 26));
  const grate = tracked(new BoxGeometry(.032, .012, .25));
  const trunk = tracked(new CylinderGeometry(.056, .08, .51, 7));
  const leaves = tracked(new IcosahedronGeometry(.32, 0));
  const trunkMat = tracked(material(0x6e4a2d));
  const leafColors = [0x3b633c, 0x487b46, 0x648c46, 0x4d7034].map(color => tracked(material(color, { flatShading: true })));
  const coverMat = {
    plus: tracked(material(0x4d7864, { metalness: .5 })),
    minus: tracked(material(0x9b5443, { metalness: .5 })),
  };
  const trim = tracked(material(0xbdb19b, { metalness: .62 }));
  const markings = new Map();

  function number(layer, text, x, y, z, ink) {
    const key = text + ink;
    if (!markings.has(key)) {
      const map = tracked(labelTexture(text, ink));
      markings.set(key, tracked(material(0xffffff, { map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 })));
    }
    mesh(layer, markerInk, markings.get(key), x, y, z, false).rotation.x = -Math.PI / 2;
  }

  function landscape(features, layer = featuresLayer) {
    for (const { x, y, kind } of features) {
      const px = X(x);
      const pz = Z(y);
      if (kind === "tree") {
        mesh(layer, coverGeometry, darkFrame, px, .026, pz).scale.set(.72, 1, .72);
        mesh(layer, trunk, trunkMat, px, .29, pz);
        for (const [index, [dx, height, dz, scale]] of [[0,.62,0,1],[-.19,.50,.03,.82],[.16,.48,.11,.86],[.05,.79,-.06,.73]].entries()) {
          const crown = mesh(layer, leaves, leafColors[index], px + dx, height, pz + dz);
          crown.scale.setScalar(scale);
          crown.rotation.y = (x + y * 3 + index) * .43;
        }
      } else {
        mesh(layer, coverGeometry, trim, px, .018, pz);
        mesh(layer, markerGeometry, coverMat[kind], px, .054, pz);
        for (const side of [-1, 1]) mesh(layer, grate, trim, px + side * .167, .084, pz);
        number(layer, kind === "plus" ? "+" : "−", px, .091, pz, "#f7edda");
      }
    }
  }

  function buildTile(layer, cells, color, value, floating = false) {
    const turfCells = cells.filter(cell => cell.mark !== "o");
    const occupied = new Set(turfCells.map(({ x, y }) => `${x},${y}`));
    for (const { x, y, mark } of turfCells) {
      const px = X(x);
      const pz = Z(y);
      mesh(layer, square, turfSides[color], px, .09, pz, !floating);
      mesh(layer, top, grassTops[(Math.abs(x * 7 + y * 3 + color)) % grass.length], px, .184, pz, false).rotation.x = -Math.PI / 2;
      for (const [dx, dy] of [[0,1],[1,0],[0,-1],[-1,0]]) {
        if (!occupied.has(`${x + dx},${y + dy}`)) mesh(layer, dx ? stripX : stripZ, edgeFinishes[color], px + dx * .474, .177, pz + dy * .474, false);
      }
      if (mark === "@") {
        mesh(layer, markerGeometry, edgeFinishes[color], px, .187, pz, false);
        number(layer, value, px, .217, pz, "#292619");
      }
    }
  }

  let flat = false;
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const aspect = width / height;
    const span = Math.max(7.22 / aspect, flat ? 5.9 : 4.8);
    camera.left = -span * aspect;
    camera.right = span * aspect;
    camera.bottom = -span;
    camera.top = span;
    camera.position.set(0, 17, flat ? .01 : 11.4);
    camera.lookAt(0, -.16, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    renderer.setSize(width, height, false);
    draw();
  }

  function draw() {
    if (!dead && !frame) frame = requestAnimationFrame(paint);
  }

  function paint(now) {
    frame = 0;
    if (dead) return;
    if (animation) {
      const progress = Math.max(0, Math.min(1, (now - animation.start) / 340));
      animation.piece.position.y = (1 - progress) ** 2 * .8;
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
      if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) return null;
      screen.set((clientX - rect.left) / rect.width * 2 - 1, -((clientY - rect.top) / rect.height * 2 - 1));
      pointer.setFromCamera(screen, camera);
      if (!pointer.ray.intersectPlane(ground, contact)) return null;
      const x = Math.floor(contact.x + PARK_WIDTH / 2);
      const y = Math.floor(contact.z + PARK_HEIGHT / 2);
      return x < 0 || y < 0 || x >= PARK_WIDTH || y >= PARK_HEIGHT ? null : { x, y };
    },
    setBoard(features, placements) {
      if (installed < features.length) {
        landscape(features.slice(installed));
        installed = features.length;
      }
      for (const piece of placements.slice(placed)) {
        const layer = new Group();
        const cells = tileFootprint(piece.tile, piece.rotation, piece.trim).map(cell => ({ ...cell, x: cell.x + piece.x, y: cell.y + piece.y }));
        buildTile(layer, cells, piece.color, piece.tile);
        placeLayer.add(layer);
        if (placed === placements.length - 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
          layer.position.y = .8;
          animation = { piece: layer, start: performance.now() };
        }
        placed += 1;
      }
      draw();
    },
    setPreview(preview, color, value) {
      moveLayer.clear();
      if (preview) {
        const floating = new Group();
        floating.position.y = .31;
        if (preview.valid) {
          if (preview.feature) landscape([{ x: preview.x, y: preview.y, kind: preview.feature }], floating);
          else buildTile(floating, preview.cells, color, value, true);
          for (const cell of preview.cells) {
            if (cell.mark !== "o") mesh(moveLayer, hitSquare, baseHit, X(cell.x), .029, Z(cell.y), false);
          }
        } else {
          for (const cell of preview.cells) {
            if (cell.blocked || cell.mark !== "o") {
              const overlay = mesh(floating, hitSquare, cell.blocked ? invalid : allowed, X(cell.x), .025, Z(cell.y), false);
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
