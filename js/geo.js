// Which fishing subarea and closures is a position in? Works offline from the saved shapes.
const Geo = (() => {
  let zones = [], closures = [];
  const ringsOf = g => g.type === 'Polygon' ? [g.coordinates] : g.coordinates; // list of polygons
  function prep(f) {
    const polys = ringsOf(f.geometry); let a = 180, b = 90, c = -180, d = -90;
    for (const p of polys) for (const [x, y] of p[0]) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
    return { p: f.properties, polys, box: [a, b, c, d], f };
  }
  const inRing = (r, x, y) => {
    let hit = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  const inside = (s, lat, lon) => {
    const [a, b, c, d] = s.box;
    if (lon < a || lon > c || lat < b || lat > d) return false;
    return s.polys.some(p => inRing(p[0], lon, lat) && !p.slice(1).some(h => inRing(h, lon, lat)));
  };
  // metres from the point to the nearest edge; gives up early when the shape is clearly further than max
  function edge(s, lat, lon, max) {
    const ky = 111320, kx = ky * Math.cos(lat * Math.PI / 180), [a, b, c, d] = s.box;
    const bx = Math.max(a - lon, 0, lon - c) * kx, by = Math.max(b - lat, 0, lat - d) * ky;
    if (Math.hypot(bx, by) > max) return Infinity;
    let best = Infinity;
    for (const p of s.polys) for (const r of p) for (let i = 1; i < r.length; i++) {
      const x1 = (r[i - 1][0] - lon) * kx, y1 = (r[i - 1][1] - lat) * ky, dx = (r[i][0] - lon) * kx - x1, dy = (r[i][1] - lat) * ky - y1;
      const L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / L)) : 0;
      const m = Math.hypot(x1 + t * dx, y1 + t * dy); if (m < best) best = m;
    }
    return best;
  }
  const NEAR = 500;
  return {
    load(z, c) { zones = z.features.map(prep); closures = c.features.map(prep); },
    zones: () => zones, closures: () => closures,
    km(a, b, c, d) { const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); },
    find(lat, lon) {
      let z = zones.find(s => inside(s, lat, lon)), off = 0;
      if (!z) { // on shore or outside: nearest subarea within 60 km
        let best = 60000;
        for (const s of zones) { const m = edge(s, lat, lon, best); if (m < best) { best = m; z = s; } }
        off = z ? best : null;
      }
      const near = z ? zones.filter(s => s !== z && s.p.LABEL !== z.p.LABEL && edge(s, lat, lon, NEAR + off) <= NEAR + off).map(s => s.p.LABEL) : [];
      const shut = [], shutNear = [];
      for (const s of closures) { if (inside(s, lat, lon)) shut.push(s.p); else if (edge(s, lat, lon, NEAR) <= NEAR) shutNear.push(s.p); }
      return { label: z && z.p.LABEL, area: z && z.p.MGNT_AREA, off, near: [...new Set(near)], shut, shutNear, shape: z };
    },
    inWater: (lat, lon) => zones.some(s => inside(s, lat, lon)),
    centre(s) { // a label point that sits inside the largest part
      const p = s.polys.reduce((m, q) => q[0].length > m[0].length ? q : m)[0]; let A = 0, X = 0, Y = 0;
      for (let i = 1; i < p.length; i++) { const k = p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1]; A += k; X += (p[i - 1][0] + p[i][0]) * k; Y += (p[i - 1][1] + p[i][1]) * k; }
      const c = A ? [Y / (3 * A), X / (3 * A)] : [p[0][1], p[0][0]];
      return inside(s, c[0], c[1]) ? c : null;
    }
  };
})();
