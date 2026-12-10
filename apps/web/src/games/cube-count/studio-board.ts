/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-explicit-any -- three.js ships no types in this workspace (see three.d.ts) */
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  OrthographicCamera,
  PCFShadowMap,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { DIFFICULTIES } from '@archive/engine/display';
import type { CubeBoard } from '../../match/match-view.ts';
import { ROTATION_MS, columnsOf, extentOf } from './cube-geometry.ts';
import type { Board } from './cube-geometry.ts';

// The lit studio scene of the cube assembly (DESIGN-4): softly beveled ivory blocks with readable seams and a
// contact shadow. Loaded lazily by ./cube-board.ts, so three.js comes down with this screen only (ARCH-10).

const FINISHES = [0xcbbcac, 0xd1c4b5, 0xc1aea6, 0xd6c6b4].map((hex) => new Color(hex));
const MAXIMUM_CUBES = Math.max(...Object.values(DIFFICULTIES).map((level) => level.max));
const LARGEST_BASE = Math.max(...Object.values(DIFFICULTIES).map((level) => level.size));
const LARGEST_HEIGHT = Math.max(...Object.values(DIFFICULTIES).map((level) => level.height));
// The turning assembly stays inside a sphere about its centre: half the base diagonal and half the height.
// The key light looks at that centre and its shadow camera covers the sphere, whatever the board.
const SHADOW_REACH = Math.ceil(Math.hypot(LARGEST_BASE, LARGEST_BASE, LARGEST_HEIGHT) / 2) + 1;
const LIGHT_DISTANCE = SHADOW_REACH * 2;
const TILT_PROJECTION = Math.SQRT1_2;

function studioLights(scene: any, renderer: any) {
  const room = new RoomEnvironment();
  const reflections = new PMREMGenerator(renderer);
  const environment = reflections.fromScene(room, 0.045);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.5;
  room.dispose();
  reflections.dispose();

  const key = new DirectionalLight(0xffe3bc, 2.65);
  const centre = LARGEST_HEIGHT / 2;
  key.target.position.set(0, centre, 0);
  scene.add(key.target);
  key.position.set(-4, 8, 5).setLength(LIGHT_DISTANCE).add(key.target.position);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, {
    left: -SHADOW_REACH,
    right: SHADOW_REACH,
    top: SHADOW_REACH,
    bottom: -SHADOW_REACH,
    near: 0.5,
    far: LIGHT_DISTANCE + SHADOW_REACH + centre,
  });
  key.shadow.normalBias = 0.025;
  key.shadow.bias = -0.00008;
  key.shadow.radius = 5;
  scene.add(key);

  const edge = new DirectionalLight(0xcdbfff, 1.6);
  edge.position.set(2, 5, -6);
  scene.add(edge);
  scene.add(new HemisphereLight(0xfff1df, 0x82727b, 0.75));
  return environment;
}

/** The studio board on this canvas, or null when the browser has no WebGL 2. */
export function createStudioBoard(canvas: HTMLCanvasElement): CubeBoard | null {
  const options = { alpha: true, antialias: true };
  const context = canvas.getContext('webgl2', options);
  if (!context) return null;
  const renderer = new WebGLRenderer({ canvas, context, ...options });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 50);
  const environment = studioLights(scene, renderer);
  const floor = new Mesh(
    new PlaneGeometry(SHADOW_REACH * 4, SHADOW_REACH * 4),
    new ShadowMaterial({ opacity: 0.4 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.015;
  floor.receiveShadow = true;
  scene.add(floor);

  const geometry = new RoundedBoxGeometry(0.954, 0.984, 0.954, 4, 0.105);
  const material = new MeshPhysicalMaterial({
    roughness: 0.34,
    metalness: 0.02,
    clearcoat: 0.34,
    clearcoatRoughness: 0.29,
  });
  const assembly = new InstancedMesh(geometry, material, MAXIMUM_CUBES);
  assembly.frustumCulled = false;
  assembly.castShadow = true;
  assembly.receiveShadow = true;
  assembly.count = 0;
  scene.add(assembly);

  const position = new Matrix4();
  let startTime = 0;
  let frame: number | undefined;
  let radius = 1;
  let midpoint = 0.5;
  let width = 0;
  let height = 0;

  function frameCamera() {
    if (!width || !height) return;
    const aspect = width / height;
    const halfY = Math.max((midpoint + radius) * TILT_PROJECTION * 1.24, (radius / aspect) * 1.2);
    const target = midpoint * 0.91;
    camera.position.set(0, target + 8, 8);
    camera.lookAt(0, target, 0);
    camera.top = halfY;
    camera.bottom = -halfY;
    camera.left = -halfY * aspect;
    camera.right = halfY * aspect;
    camera.updateProjectionMatrix();
  }

  const observer = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height, false);
    frameCamera();
  });
  observer.observe(canvas);

  function draw(time: number) {
    frame = requestAnimationFrame(draw);
    if (!width || !height) return;
    assembly.rotation.y = ((time - startTime) / ROTATION_MS) * Math.PI * 2;
    renderer.render(scene, camera);
  }

  function clear() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (width && height) renderer.clear();
  }

  return {
    set(board, elapsed) {
      const columns = columnsOf(board as Board);
      const extent = extentOf(columns);
      radius = extent.radius;
      midpoint = extent.halfHeight;
      let index = 0;
      for (const { x, z, height: layers } of columns) {
        for (let y = 0; y < layers; y += 1) {
          position.makeTranslation(x - extent.centerX, y + 0.491, z - extent.centerZ);
          assembly.setMatrixAt(index, position);
          assembly.setColorAt(index, FINISHES[(x + 3 * z + 7 * y) % FINISHES.length]);
          index += 1;
        }
      }
      assembly.count = index;
      assembly.instanceMatrix.needsUpdate = true;
      assembly.instanceColor.needsUpdate = true;

      startTime = performance.now() - Math.max(0, elapsed);
      frameCamera();
      frame ??= requestAnimationFrame(draw);
    },
    clear,
    dispose() {
      clear();
      observer.disconnect();
      assembly.dispose();
      geometry.dispose();
      material.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      for (const object of scene.children) object.shadow?.dispose();
      environment.dispose();
      renderer.dispose();
      // Dropping the renderer leaves its context to the garbage collector; Safari allows few at once.
      if (!(context as WebGL2RenderingContext).isContextLost()) renderer.forceContextLoss();
    },
  };
}
