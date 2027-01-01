// Parking signs. The sign itself says what kind of parking it is, so colour is only a second hint:
//   square "P"           – a car park (площадка)
//   "P" under a roof     – a garage, multi-storey or underground
//   a car on a long sign – places along the street
// and a small badge says whether it costs money: a coin = paid, a crossed-out coin = free, no badge = not stated.
// The same shapes are drawn as SVG (list, markers, legend) and on a canvas (icons inside the map).

const P = 'M11 25.5V8.5h7a5.4 5.4 0 0 1 0 10.8h-3.4v6.2z M14.6 11.8v4.2h3a2.1 2.1 0 0 0 0-4.2z';
const SHAPE = {
  lot: 'M8 3h16a5 5 0 0 1 5 5v16a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5z',
  garage: 'M16 1.8L29.2 11v15a3.6 3.6 0 0 1-3.6 3.6H6.4A3.6 3.6 0 0 1 2.800 26V11z',
  street: 'M9 7h14a9 9 0 0 1 0 18H9A9 9 0 0 1 9 7z',
};
const CAR = 'M6.2 19.6v-2.5c0-.8.5-1.400 1.300-1.600l2.500-.5 2-2.900c.5-.7 1.200-1.100 2-1.100h4.700c.8 0 1.500.3 2 1l2.300 2.900 1.700.4c.8.2 1.300.8 1.300 1.600v2.700c0 .5-.4.900-.9.900h-1a2.300 2.300 0 0 0-4.600 0h-5.800a2.300 2.300 0 0 0-4.600 0H7.100c-.5 0-.9-.4-.9-.9z';

export const signKind = (p) => (p.kind === 'street' ? 'street' : p.kind === 'lot' ? 'lot' : 'garage');
export const feeKind = (p) => (p.fee === 1 ? 'paid' : p.fee === 0 ? 'free' : 'unknown');
export const KINDS = ['lot', 'garage', 'street'];
export const FEES = ['paid', 'free', 'unknown'];

/** Drawing steps on a 32 × 32 field; `c` gives the colours: { lot, garage, street, ink, edge }. */
function steps(kind, fee, c) {
  const out = [{ d: SHAPE[kind], fill: c[kind], stroke: c.edge, width: 2 }];
  if (kind === 'street') {
    out.push({ d: CAR, fill: c.ink });
    out.push({ circle: [11.3, 20.4, 1.7], fill: c.ink }, { circle: [21.2, 20.4, 1.7], fill: c.ink });
  } else out.push({ d: P, fill: '#ffffff', rule: 'evenodd', shift: kind === 'garage' ? [0, 2.2] : [0, -0.8] });
  if (fee !== 'unknown') {
    const [x, y] = kind === 'street' ? [26.5, 8] : [26, 6];
    out.push({ circle: [x, y, 5.6], fill: c.edge });
    out.push({ circle: [x, y, 4.4], fill: '#f5b921' });
    out.push({ circle: [x, y, 2.5], fill: 'none', stroke: '#8a5a00', width: 1.1 });
    if (fee === 'free') {
      out.push({ line: [x - 4.6, y + 4.6, x + 4.6, y - 4.6], stroke: c.edge, width: 3.6 });
      out.push({ line: [x - 4.4, y + 4.4, x + 4.4, y - 4.4], stroke: '#d21f3c', width: 1.9 });
    }
  }
  return out;
}

/** The sign as inline SVG; colours follow the page theme through CSS variables. */
export function signSvg(kind, fee, size = 32) {
  const c = { lot: 'var(--lot)', garage: 'var(--garage)', street: 'var(--street)', ink: 'var(--street-ink)', edge: 'var(--panel)' };
  let body = '';
  for (const s of steps(kind, fee, c)) {
    const paint = `fill="${s.fill || 'none'}"` + (s.stroke ? ` stroke="${s.stroke}" stroke-width="${s.width}" stroke-linecap="round"` : '');
    if (s.d) body += `<path d="${s.d}" ${paint}${s.rule ? ' fill-rule="evenodd"' : ''}${s.shift ? ` transform="translate(${s.shift[0]} ${s.shift[1]})"` : ''}/>`;
    else if (s.circle) body += `<circle cx="${s.circle[0]}" cy="${s.circle[1]}" r="${s.circle[2]}" ${paint}/>`;
    else body += `<path d="M${s.line[0]} ${s.line[1]}L${s.line[2]} ${s.line[3]}" ${paint}/>`;
  }
  return `<svg class="sig" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">${body}</svg>`;
}

/** The sign as pixels for the map: { width, height, data } at twice the drawn size for sharp screens. */
export function signImage(kind, fee, colors, size = 26) {
  const px = size * 2;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const g = canvas.getContext('2d');
  g.scale(px / 32, px / 32);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const s of steps(kind, fee, colors)) {
    g.save();
    if (s.shift) g.translate(s.shift[0], s.shift[1]);
    let path;
    if (s.d) path = new Path2D(s.d);
    else {
      path = new Path2D();
      if (s.circle) path.arc(s.circle[0], s.circle[1], s.circle[2], 0, Math.PI * 2);
      else {
        path.moveTo(s.line[0], s.line[1]);
        path.lineTo(s.line[2], s.line[3]);
      }
    }
    if (s.stroke) {
      g.strokeStyle = s.stroke;
      g.lineWidth = s.width;
      g.stroke(path);
    }
    if (s.fill && s.fill !== 'none') {
      g.fillStyle = s.fill;
      g.fill(path, s.rule || 'nonzero');
    }
    g.restore();
  }
  return g.getImageData(0, 0, px, px);
}
