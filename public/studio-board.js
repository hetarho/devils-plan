import {
  ACESFilmicToneMapping, Color, DirectionalLight, HemisphereLight,
  InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial, OrthographicCamera,
  PCFShadowMap, PlaneGeometry, PMREMGenerator, Scene, ShadowMaterial, WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "/vendor/RoundedBoxGeometry.js";
import { RoomEnvironment } from "/vendor/RoomEnvironment.js";
import { DIFFICULTIES, ROTATION_MS } from "./puzzles.js";

const finishes = [0xcbbcac, 0xd1c4b5, 0xc1aea6, 0xd6c6b4].map(hex => new Color(hex));
const maximumCubes = Math.max(...Object.values(DIFFICULTIES).map(difficulty => difficulty.max));
const tiltProjection = Math.SQRT1_2;

function studioLights(scene, renderer) {
  const room = new RoomEnvironment();
  const reflections = new PMREMGenerator(renderer);
  const environment = reflections.fromScene(room, 0.045);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.5;
  room.dispose();
  reflections.dispose();

  const key = new DirectionalLight(0xffe3bc, 2.65);
  key.position.set(-4, 8, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 18 });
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

function makeFloor(scene) {
  const floor = new Mesh(new PlaneGeometry(23, 23), new ShadowMaterial({ opacity: 0.40 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.015;
  floor.receiveShadow = true;
  scene.add(floor);
  return floor;
}

export function createStudioBoard(canvas) {
  const options = { alpha: true, antialias: true };
  const context = canvas.getContext("webgl2", options);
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
  const floor = makeFloor(scene);
  const geometry = new RoundedBoxGeometry(0.954, 0.984, 0.954, 4, 0.105);
  const material = new MeshPhysicalMaterial({
    roughness: 0.34,
    metalness: 0.02,
    clearcoat: 0.34,
    clearcoatRoughness: 0.29,
  });
  const assembly = new InstancedMesh(geometry, material, maximumCubes);
  assembly.frustumCulled = false;
  assembly.castShadow = true;
  assembly.receiveShadow = true;
  assembly.count = 0;
  scene.add(assembly);

  const position = new Matrix4();
  let startTime = 0;
  let frame;
  let radius = 1;
  let midpoint = 0.5;
  let width = 0;
  let height = 0;

  function frameCamera() {
    if (!width || !height) return;
    const aspect = width / height;
    const halfY = Math.max((midpoint + radius) * tiltProjection * 1.24, radius / aspect * 1.2);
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

  function draw(time) {
    frame = requestAnimationFrame(draw);
    if (!width || !height) return;
    assembly.rotation.y = (time - startTime) / ROTATION_MS * Math.PI * 2;
    renderer.render(scene, camera);
  }

  function clear() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (width && height) renderer.clear();
  }

  return {
    set(board, elapsed) {
      const columns = board.flatMap((row, x) => row.flatMap((layers, z) =>
        layers > 0 ? [{ x, z, layers }] : []));
      const xExtent = columns.map(column => column.x);
      const zExtent = columns.map(column => column.z);
      const minX = Math.min(...xExtent);
      const maxX = Math.max(...xExtent);
      const minZ = Math.min(...zExtent);
      const maxZ = Math.max(...zExtent);
      const centerX = (minX + maxX) / 2;
      const centerZ = (minZ + maxZ) / 2;
      radius = Math.hypot((maxX - minX + 1) / 2, (maxZ - minZ + 1) / 2);
      midpoint = Math.max(...columns.map(column => column.layers)) / 2;
      let index = 0;
      for (const { x, z, layers } of columns) {
        for (let y = 0; y < layers; y += 1) {
          position.makeTranslation(x - centerX, y + 0.491, z - centerZ);
          assembly.setMatrixAt(index, position);
          assembly.setColorAt(index, finishes[(x + 3 * z + 7 * y) % finishes.length]);
          index += 1;
        }
      }
      assembly.count = index;
      assembly.instanceMatrix.needsUpdate = true;
      assembly.instanceColor.needsUpdate = true;

      startTime = performance.now() - Math.max(0, elapsed);
      frameCamera();
      if (frame === undefined) frame = requestAnimationFrame(draw);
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
      if (!context.isContextLost()) renderer.forceContextLoss();
    },
  };
}
