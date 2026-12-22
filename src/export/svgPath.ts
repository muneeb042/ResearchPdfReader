import { appendBezierCurve, closePath, lineTo, moveTo, type PDFOperator } from '@cantoo/pdf-lib';

/** Turns absolute SVG path data (M L H V Q T C S Z) into PDF path operators. */
export function pathOperators(d: string): PDFOperator[] {
  const ops: PDFOperator[] = [];
  let x = 0, y = 0, startX = 0, startY = 0;
  let control: { x: number; y: number } | null = null;
  const quadratic = (cx: number, cy: number, ex: number, ey: number) => {
    ops.push(appendBezierCurve(x + (2 / 3) * (cx - x), y + (2 / 3) * (cy - y), ex + (2 / 3) * (cx - ex), ey + (2 / 3) * (cy - ey), ex, ey));
    control = { x: cx, y: cy }; x = ex; y = ey;
  };
  for (const [, command, body] of d.matchAll(/([MLHVQTCSZ])([^MLHVQTCSZ]*)/gi)) {
    const n = (body!.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number);
    let first = true;
    const sizes: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4, Z: 0 };
    const kind = command!.toUpperCase();
    const size = sizes[kind]!;
    if (kind === 'Z') { ops.push(closePath()); x = startX; y = startY; control = null; continue; }
    for (let i = 0; i + size <= n.length; i += size) {
      const a = n.slice(i, i + size) as [number, number, number, number, number, number];
      switch (kind) {
        case 'M':
          [x, y] = a;
          if (first) { ops.push(moveTo(x, y)); startX = x; startY = y; } else ops.push(lineTo(x, y));
          control = null; break;
        case 'L': [x, y] = a; ops.push(lineTo(x, y)); control = null; break;
        case 'H': [x] = a; ops.push(lineTo(x, y)); control = null; break;
        case 'V': [y] = a; ops.push(lineTo(x, y)); control = null; break;
        case 'Q': quadratic(a[0], a[1], a[2], a[3]); break;
        case 'T': {
          const c: { x: number; y: number } | null = control;
          quadratic(c ? 2 * x - c.x : x, c ? 2 * y - c.y : y, a[0], a[1]); break;
        }
        case 'C': ops.push(appendBezierCurve(...a)); control = { x: a[2], y: a[3] }; x = a[4]; y = a[5]; break;
        case 'S': {
          const c: { x: number; y: number } | null = control;
          ops.push(appendBezierCurve(c ? 2 * x - c.x : x, c ? 2 * y - c.y : y, a[0], a[1], a[2], a[3]));
          control = { x: a[0], y: a[1] }; x = a[2]; y = a[3];
        }
      }
      first = false;
    }
  }
  return ops;
}
