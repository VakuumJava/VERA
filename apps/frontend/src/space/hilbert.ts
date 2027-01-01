// Position d along a Hilbert curve of the given order, as grid coordinates.
// Neighbours in the file stay neighbours on the plane.
export function hilbert(order: number, d: number): [number, number] {
  let x = 0,
    y = 0,
    rest = d;
  for (let side = 1; side < 1 << order; side *= 2) {
    const rx = 1 & (rest >> 1);
    const ry = 1 & (rest ^ rx);
    if (!ry) {
      if (rx) {
        x = side - 1 - x;
        y = side - 1 - y;
      }
      [x, y] = [y, x];
    }
    x += side * rx;
    y += side * ry;
    rest >>= 2;
  }
  return [x, y];
}
