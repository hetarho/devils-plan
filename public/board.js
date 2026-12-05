import { ROTATION_MS } from "./puzzles.js";

const elevation = Math.PI / 4;
const tiltSin = Math.sin(elevation);
const tiltCos = Math.cos(elevation);
const faceDefinitions = [
  { normal: [0, 1, 0], fill: "#ded1bc", points: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { normal: [1, 0, 0], fill: "#a59180", points: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { normal: [-1, 0, 0], fill: "#8a7975", points: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { normal: [0, 0, 1], fill: "#b9a797", points: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { normal: [0, 0, -1], fill: "#766663", points: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
];

function geometry(board) {
  const faces = [];
  const columns = board.flatMap((row, x) => row.flatMap((height, z) => height ? [{ x, z, height }] : []));
  const minX = Math.min(...columns.map(column => column.x));
  const maxX = Math.max(...columns.map(column => column.x)) + 1;
  const minZ = Math.min(...columns.map(column => column.z));
  const maxZ = Math.max(...columns.map(column => column.z)) + 1;
  const halfHeight = Math.max(...columns.map(column => column.height)) / 2;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;

  for (const { x, z, height } of columns) {
    for (let y = 0; y < height; y += 1) {
      for (const { normal, fill, points } of faceDefinitions) {
        const [dx, dy, dz] = normal;
        if ((board[x + dx]?.[z + dz] ?? 0) > y + dy) continue;
        faces.push({
          normal,
          fill,
          points: points.map(([u, v, w]) => [x + u - centerX, y + v - halfHeight, z + w - centerZ]),
        });
      }
    }
  }
  return { faces, halfHeight, radius: Math.hypot((maxX - minX) / 2, (maxZ - minZ) / 2) };
}

function createCanvasBoard(canvas) {
  const context = canvas.getContext("2d");
  let mesh;
  let frame;
  let clockStart;
  let width = 0;
  let height = 0;
  let pixelRatio = 1;

  function draw(time) {
    if (!mesh) return;
    frame = requestAnimationFrame(draw);
    if (!width || !height) return;
    const angle = ((time - clockStart) / ROTATION_MS) * Math.PI * 2;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const { faces, halfHeight, radius } = mesh;
    const verticalRadius = tiltCos * halfHeight + tiltSin * radius;
    const scale = Math.min(width * 0.41 / radius, height * 0.4 / verticalRadius, 69);
    const screenX = width / 2;
    const screenY = height * 0.49;

    function facing([x, y, z]) {
      return tiltSin * y + tiltCos * (cos * z - sin * x);
    }
    function project([x, y, z]) {
      return [
        screenX + (cos * x + sin * z) * scale,
        screenY - (tiltCos * y - tiltSin * (cos * z - sin * x)) * scale,
      ];
    }

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    const visible = faces
      .filter(face => facing(face.normal) > 0.0001)
      .map(face => ({ ...face, depth: face.points.reduce((sum, point) => sum + facing(point), 0) / 4 }))
      .sort((a, b) => a.depth - b.depth);

    for (const { points, fill } of visible) {
      const [first, ...rest] = points.map(project);
      context.beginPath();
      context.moveTo(...first);
      for (const point of rest) context.lineTo(...point);
      context.closePath();
      context.fillStyle = fill;
      context.fill();
      context.lineWidth = 1;
      context.strokeStyle = "#46372b";
      context.lineJoin = "round";
      context.stroke();
    }
  }

  const observer = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
  });
  observer.observe(canvas);

  function clear() {
    mesh = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    context.clearRect(0, 0, width, height);
  }

  return {
    set(board, elapsed) {
      mesh = geometry(board);
      clockStart = performance.now() - Math.max(0, elapsed);
      if (frame === undefined) frame = requestAnimationFrame(draw);
    },
    clear,
    dispose() {
      clear();
      observer.disconnect();
    },
  };
}

export function createBoard(canvas) {
  let active = createCanvasBoard(canvas);
  canvas.dataset.renderer = "canvas";
  let loading;
  let round;
  let disposed = false;
  let lostListener;

  function renderCurrent() {
    if (round) active.set(round.board, performance.now() - round.start);
  }

  function loadStudio() {
    loading = import("./studio-board.js").then(({ createStudioBoard }) => {
      if (disposed) return;
      const next = canvas.cloneNode(false);
      const studio = createStudioBoard(next);
      if (!studio) return;
      next.dataset.renderer = "studio";
      active.dispose();
      canvas.replaceWith(next);
      canvas = next;
      active = studio;
      lostListener = () => {
        const replacement = next.cloneNode(false);
        replacement.dataset.renderer = "canvas";
        studio.dispose();
        next.replaceWith(replacement);
        canvas = replacement;
        active = createCanvasBoard(canvas);
        renderCurrent();
      };
      next.addEventListener("webglcontextlost", lostListener, { once: true });
      renderCurrent();
    }).catch(() => {
      // Keep the working Canvas view when the renderer cannot start.
    });
  }

  return {
    set(board, elapsed) {
      if (disposed) return;
      round = { board, start: performance.now() - Math.max(0, elapsed) };
      renderCurrent();
      if (!loading) loadStudio();
    },
    clear() {
      round = undefined;
      active.clear();
    },
    // Gives back the renderer and its WebGL context. A studio module still loading is discarded when it arrives.
    dispose() {
      disposed = true;
      round = undefined;
      if (lostListener) canvas.removeEventListener("webglcontextlost", lostListener);
      active.dispose();
    },
  };
}
