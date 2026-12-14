// pdfdom.js — polyfill minimal DOMMatrix / ImageData / Path2D untuk pdfjs-dist di Node.js
// pdfjs-dist membutuhkan global ini saat modul dimuat. TerjemahBuku hanya mengekstrak
// TEKS PDF (tidak merender kanvas), sehingga implementasi 2D-afine berikut sudah cukup.
// Berkas ini HARUS diimpor sebelum 'pdf-parse'.

class DOMMatrix {
  constructor(init) {
    if (typeof init === 'string' && init.trim()) {
      const nums = init.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      if (nums.length === 6) init = nums;
    }
    if (Array.isArray(init) && init.length === 6) {
      [this.a, this.b, this.c, this.d, this.e, this.f] = init.map(Number);
    } else if (Array.isArray(init) && init.length === 16) {
      this.a = +init[0]; this.b = +init[1]; this.c = +init[4];
      this.d = +init[5]; this.e = +init[12]; this.f = +init[13];
    } else if (init instanceof DOMMatrix) {
      ({ a: this.a, b: this.b, c: this.c, d: this.d, e: this.e, f: this.f } = init);
    } else {
      this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0;
    }
  }

  get is2D() { return true; }
  get isIdentity() {
    return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0;
  }

  _mul(o) {
    return new DOMMatrix([
      this.a * o.a + this.c * o.b,
      this.b * o.a + this.d * o.b,
      this.a * o.c + this.c * o.d,
      this.b * o.c + this.d * o.d,
      this.a * o.e + this.c * o.f + this.e,
      this.b * o.e + this.d * o.f + this.f,
    ]);
  }

  multiply(other) { return this._mul(other instanceof DOMMatrix ? other : new DOMMatrix(other)); }
  multiplySelf(other) { return Object.assign(this, this.multiply(other)); }
  translate(x = 0, y = 0) { return this._mul(new DOMMatrix([1, 0, 0, 1, x, y])); }
  translateSelf(x = 0, y = 0) { return Object.assign(this, this.translate(x, y)); }
  scale(sx = 1, sy = sx) { return this._mul(new DOMMatrix([sx, 0, 0, sy, 0, 0])); }
  scaleSelf(sx = 1, sy = sx) { return Object.assign(this, this.scale(sx, sy)); }
  rotate(deg = 0) {
    const r = (deg * Math.PI) / 180;
    const cos = Math.cos(r), sin = Math.sin(r);
    return this._mul(new DOMMatrix([cos, sin, -sin, cos, 0, 0]));
  }
  rotateSelf(deg = 0) { return Object.assign(this, this.rotate(deg)); }
  inverse() {
    const det = this.a * this.d - this.b * this.c;
    if (!det || !Number.isFinite(det)) return new DOMMatrix();
    const { a, b, c, d, e, f } = this;
    return new DOMMatrix([
      d / det, -b / det, -c / det, a / det,
      (c * f - d * e) / det, (b * e - a * f) / det,
    ]);
  }
  invertSelf() { return Object.assign(this, this.inverse()); }
  transformPoint(p = {}) {
    return {
      x: this.a * (p.x ?? 0) + this.c * (p.y ?? 0) + this.e,
      y: this.b * (p.x ?? 0) + this.d * (p.y ?? 0) + this.f,
      z: 0, w: 1,
    };
  }
  toJSON() {
    return { a: this.a, b: this.b, c: this.c, d: this.d, e: this.e, f: this.f };
  }
}

class ImageData {
  constructor(dataOrWidth, widthOrHeight, height) {
    if (Array.isArray(dataOrWidth) || dataOrWidth instanceof Uint8ClampedArray) {
      this.data = dataOrWidth;
      this.width = widthOrHeight;
      this.height = height;
    } else {
      this.data = new Uint8ClampedArray(dataOrWidth * widthOrHeight * 4);
      this.width = dataOrWidth;
      this.height = widthOrHeight;
    }
  }
}

class Path2D {
  constructor() { this._ops = []; }
  addPath() { this._ops.push(['addPath']); }
  moveTo(x, y) { this._ops.push(['moveTo', x, y]); }
  lineTo(x, y) { this._ops.push(['lineTo', x, y]); }
  bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y) { this._ops.push(['bezierCurveTo', cp1x, cp1y, cp2x, cp2y, x, y]); }
  quadraticCurveTo(cpx, cpy, x, y) { this._ops.push(['quadraticCurveTo', cpx, cpy, x, y]); }
  closePath() { this._ops.push(['closePath']); }
  arc(x, y, r, start, end, ccw) { this._ops.push(['arc', x, y, r, start, end, ccw]); }
  arcTo(x1, y1, x2, y2, r) { this._ops.push(['arcTo', x1, y1, x2, y2, r]); }
  ellipse(x, y, rx, ry, rot, start, end, ccw) { this._ops.push(['ellipse', x, y, rx, ry, rot, start, end, ccw]); }
  rect(x, y, w, h) { this._ops.push(['rect', x, y, w, h]); }
}

const g = globalThis;
if (typeof g.DOMMatrix === 'undefined') g.DOMMatrix = DOMMatrix;
if (typeof g.ImageData === 'undefined') g.ImageData = ImageData;
if (typeof g.Path2D === 'undefined') g.Path2D = Path2D;

export { DOMMatrix, ImageData, Path2D };
