const palettes = {
  violet: ["#bca0ff", "#8362cf", "#6647a9", "#d6c2ff"],
  mint: ["#a1ecd9", "#5dbda9", "#448d89", "#c2f5e8"],
};

export function createBoard(canvas, onRotate) {
  const context = canvas.getContext("2d");
  let board = Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => []));
  let angle = 0;
  let viewFloor = null;

  function polygon(points, fill, stroke, width = 1) {
    context.beginPath();
    context.moveTo(...points[0]);
    for (const point of points.slice(1)) context.lineTo(...point);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = width;
      context.stroke();
    }
  }

  function draw() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.lineJoin = "round";

    const n = board.length;
    const cells = board.flatMap((row, x) => row.map((stack, y) => {
      const [viewX, viewY] = [
        [x, y], [n - 1 - y, x], [n - 1 - x, n - 1 - y], [y, n - 1 - x],
      ][angle];
      const visible = viewFloor === null ? stack : stack.slice(viewFloor, viewFloor + 1);
      return { x: viewX, y: viewY, stack: visible };
    })).sort((a, b) => (a.x + a.y) - (b.x + b.y));

    const floorEdge = n * 0.49;
    const topEdge = cells.reduce((top, { x, y, stack }) =>
      Math.min(top, (x + y - n) * 0.49 - stack.length * 0.83), -floorEdge);
    const bottomEdge = floorEdge + 0.25;
    const cell = Math.min(width / (n * 2 + 1.6), (height - 45) / (bottomEdge - topEdge), 50);
    const vertical = cell * 0.83;
    const startX = width / 2;
    const startY = (height - (topEdge + bottomEdge) * cell) / 2;

    function point(x, y, z) {
      return [startX + (x - y) * cell, startY + (x + y - n) * cell * 0.49 - z * vertical];
    }

    const floor = [point(0, 0, 0), point(n, 0, 0), point(n, n, 0), point(0, n, 0)];
    context.save();
    context.shadowColor = "#08040f";
    context.shadowBlur = 18;
    context.shadowOffsetY = 13;
    polygon(floor, "#201931");
    context.restore();
    const [back, right, front, left] = floor;
    const sink = ([x, y]) => [x, y + 7];
    polygon([left, front, sink(front), sink(left)], "#171322", "#2b213b");
    polygon([right, front, sink(front), sink(right)], "#100d17", "#2b213b");
    polygon([back, right, front, left], "#2a2140", "#453757");
    for (const { x, y, stack } of cells) {
      polygon([point(x, y, 0), point(x + 1, y, 0), point(x + 1, y + 1, 0), point(x, y + 1, 0)],
        stack.length ? "#2c2240" : (x + y) % 2 ? "#272035" : "#251e32", "#3b304d", 0.85);
    }

    for (const { x, y, stack } of cells) {
      stack.forEach((color, z) => {
        const [top, wallA, wallB, highlight] = palettes[color];
        const inset = 0.026;
        const a = x + inset;
        const b = y + inset;
        const c = x + 1 - inset;
        const d = y + 1 - inset;
        const high = z + 0.985;
        const bottom = z + 0.02;
        const rear = point(a, b, high);
        const right = point(c, b, high);
        const front = point(c, d, high);
        const left = point(a, d, high);
        const lowFront = point(c, d, bottom);
        polygon([left, front, lowFront, point(a, d, bottom)], wallA, "#29233f");
        polygon([right, front, lowFront, point(c, b, bottom)], wallB, "#29233f");
        polygon([rear, right, front, left], top, highlight, 0.8);
      });
    }
  }

  new ResizeObserver(draw).observe(canvas);
  return {
    set(next) {
      if (board === next) return;
      board = next;
      angle = 0;
      viewFloor = null;
      onRotate(angle);
      draw();
    },
    showFloor(floor) {
      viewFloor = floor;
      draw();
    },
    rotate(direction) {
      angle = (angle + direction + 4) % 4;
      onRotate(angle);
      draw();
    },
  };
}
