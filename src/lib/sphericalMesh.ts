import earcut from "earcut";
import * as THREE from "three";
import { latLngToVec3, stepLatLng } from "./geography";
import { AtomicRegion, CompactPathPoint, SharedArc } from "./types";

/**
 * Triangulates 2D [lng, lat] polygon rings (outer + holes) with earcut,
 * applies watertight edge-conditioned (conforming) subdivision so no edge
 * exceeds `maxEdgeDeg` and zero T-junctions form between adjacent triangles,
 * and projects onto exact `radius` (e.g. R = 1.0000 for unified layering).
 */
export function buildSphericalPolygonGeometry(
  polygons: number[][][][],
  radius: number,
  maxEdgeDeg = 1.8
): THREE.BufferGeometry {
  const outPositions: number[] = [];
  const outNormals: number[] = [];

  const maxEdgeSq = maxEdgeDeg * maxEdgeDeg;
  const maxDepth = 10;

  const emitSubdividedTriangle = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
    depth: number
  ) => {
    if (
      Math.abs(ax - bx) > 160 ||
      Math.abs(bx - cx) > 160 ||
      Math.abs(cx - ax) > 160
    ) {
      return;
    }

    const dab = (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
    const dbc = (bx - cx) * (bx - cx) + (by - cy) * (by - cy);
    const dca = (cx - ax) * (cx - ax) + (cy - ay) * (cy - ay);

    const sAB = dab > maxEdgeSq;
    const sBC = dbc > maxEdgeSq;
    const sCA = dca > maxEdgeSq;

    if (depth < maxDepth && (sAB || sBC || sCA)) {
      const splitCount = (sAB ? 1 : 0) + (sBC ? 1 : 0) + (sCA ? 1 : 0);

      if (splitCount === 3) {
        // 1-to-4 conforming split: every edge bisected identically by neighbors
        const abx = (ax + bx) * 0.5;
        const aby = (ay + by) * 0.5;
        const bcx = (bx + cx) * 0.5;
        const bcy = (by + cy) * 0.5;
        const cax = (cx + ax) * 0.5;
        const cay = (cy + ay) * 0.5;
        emitSubdividedTriangle(ax, ay, abx, aby, cax, cay, depth + 1);
        emitSubdividedTriangle(abx, aby, bx, by, bcx, bcy, depth + 1);
        emitSubdividedTriangle(cax, cay, bcx, bcy, cx, cy, depth + 1);
        emitSubdividedTriangle(abx, aby, bcx, bcy, cax, cay, depth + 1);
        return;
      }

      if (splitCount === 2) {
        // Rotate cyclically so the single unsplit edge is (x1, y1) -> (x2, y2)
        let x0 = ax,
          y0 = ay,
          x1 = bx,
          y1 = by,
          x2 = cx,
          y2 = cy;
        if (!sAB) {
          x0 = cx;
          y0 = cy;
          x1 = ax;
          y1 = ay;
          x2 = bx;
          y2 = by;
        } else if (!sCA) {
          x0 = bx;
          y0 = by;
          x1 = cx;
          y1 = cy;
          x2 = ax;
          y2 = ay;
        }
        const m01x = (x0 + x1) * 0.5;
        const m01y = (y0 + y1) * 0.5;
        const m02x = (x0 + x2) * 0.5;
        const m02y = (y0 + y2) * 0.5;

        emitSubdividedTriangle(x0, y0, m01x, m01y, m02x, m02y, depth + 1);

        // Split remaining quad (m01, x1, x2, m02) along its shorter diagonal
        const d1 = (m01x - x2) * (m01x - x2) + (m01y - y2) * (m01y - y2);
        const d2 = (x1 - m02x) * (x1 - m02x) + (y1 - m02y) * (y1 - m02y);
        if (d1 <= d2) {
          emitSubdividedTriangle(m01x, m01y, x1, y1, x2, y2, depth + 1);
          emitSubdividedTriangle(m01x, m01y, x2, y2, m02x, m02y, depth + 1);
        } else {
          emitSubdividedTriangle(m01x, m01y, x1, y1, m02x, m02y, depth + 1);
          emitSubdividedTriangle(x1, y1, x2, y2, m02x, m02y, depth + 1);
        }
        return;
      }

      // splitCount === 1
      if (sAB) {
        const mx = (ax + bx) * 0.5;
        const my = (ay + by) * 0.5;
        emitSubdividedTriangle(ax, ay, mx, my, cx, cy, depth + 1);
        emitSubdividedTriangle(mx, my, bx, by, cx, cy, depth + 1);
      } else if (sBC) {
        const mx = (bx + cx) * 0.5;
        const my = (by + cy) * 0.5;
        emitSubdividedTriangle(ax, ay, bx, by, mx, my, depth + 1);
        emitSubdividedTriangle(ax, ay, mx, my, cx, cy, depth + 1);
      } else {
        const mx = (cx + ax) * 0.5;
        const my = (cy + ay) * 0.5;
        emitSubdividedTriangle(ax, ay, bx, by, mx, my, depth + 1);
        emitSubdividedTriangle(mx, my, bx, by, cx, cy, depth + 1);
      }
      return;
    }

    const vA = latLngToVec3(ay, ax, radius);
    const vB = latLngToVec3(by, bx, radius);
    const vC = latLngToVec3(cy, cx, radius);

    const e1x = vB[0] - vA[0];
    const e1y = vB[1] - vA[1];
    const e1z = vB[2] - vA[2];
    const e2x = vC[0] - vA[0];
    const e2y = vC[1] - vA[1];
    const e2z = vC[2] - vA[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const dotOut = nx * vA[0] + ny * vA[1] + nz * vA[2];

    if (dotOut >= 0) {
      outPositions.push(
        vA[0], vA[1], vA[2],
        vB[0], vB[1], vB[2],
        vC[0], vC[1], vC[2]
      );
      outNormals.push(
        vA[0] / radius, vA[1] / radius, vA[2] / radius,
        vB[0] / radius, vB[1] / radius, vB[2] / radius,
        vC[0] / radius, vC[1] / radius, vC[2] / radius
      );
    } else {
      outPositions.push(
        vA[0], vA[1], vA[2],
        vC[0], vC[1], vC[2],
        vB[0], vB[1], vB[2]
      );
      outNormals.push(
        vA[0] / radius, vA[1] / radius, vA[2] / radius,
        vC[0] / radius, vC[1] / radius, vC[2] / radius,
        vB[0] / radius, vB[1] / radius, vB[2] / radius
      );
    }
  };

  for (let p = 0; p < polygons.length; p++) {
    const poly = polygons[p];
    if (!poly || poly.length === 0 || poly[0].length < 3) continue;

    const flatCoords: number[] = [];
    const holeIndices: number[] = [];

    for (let r = 0; r < poly.length; r++) {
      const ring = poly[r];
      if (r > 0) holeIndices.push(flatCoords.length / 2);
      const end =
        ring.length > 1 &&
        ring[0][0] === ring[ring.length - 1][0] &&
        ring[0][1] === ring[ring.length - 1][1]
          ? ring.length - 1
          : ring.length;
      for (let i = 0; i < end; i++) {
        flatCoords.push(ring[i][0], ring[i][1]);
      }
    }

    if (flatCoords.length < 6) continue;
    const indices = earcut(
      flatCoords,
      holeIndices.length ? holeIndices : undefined,
      2
    );

    for (let t = 0; t < indices.length; t += 3) {
      const ia = indices[t] * 2;
      const ib = indices[t + 1] * 2;
      const ic = indices[t + 2] * 2;
      emitSubdividedTriangle(
        flatCoords[ia],
        flatCoords[ia + 1],
        flatCoords[ib],
        flatCoords[ib + 1],
        flatCoords[ic],
        flatCoords[ic + 1],
        0
      );
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(outPositions, 3)
  );
  geom.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(outNormals, 3)
  );
  return geom;
}

/**
 * Builds crisp 3D spherical LineSegments from closed polygon rings (for the single smooth coastline curve)
 */
export function buildSphericalLineGeometry(
  polygons: number[][][][],
  radius: number
): THREE.BufferGeometry {
  const lines: number[][][] = [];
  for (let p = 0; p < polygons.length; p++) {
    for (let r = 0; r < polygons[p].length; r++) {
      lines.push(polygons[p][r]);
    }
  }
  return buildSphericalPolylineGeometry(lines, radius);
}

/**
 * Builds crisp 3D spherical LineSegments from open polylines (for inland-only borders & coastal ripple arcs)
 */
export function buildSphericalPolylineGeometry(
  polylines: number[][][],
  radius: number
): THREE.BufferGeometry {
  const verts: number[] = [];

  for (let l = 0; l < polylines.length; l++) {
    const line = polylines[l];
    if (!line || line.length < 2) continue;
    for (let i = 0; i < line.length - 1; i++) {
      const [lng1, lat1] = line[i];
      const [lng2, lat2] = line[i + 1];
      if (Math.abs(lng2 - lng1) > 160) continue;
      const dDeg = Math.hypot(lng2 - lng1, lat2 - lat1);
      if (dDeg <= 0.65) {
        const v0 = latLngToVec3(lat1, lng1, radius);
        const v1 = latLngToVec3(lat2, lng2, radius);
        verts.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2]);
      } else {
        const steps = Math.ceil(dDeg / 0.6);
        for (let s = 0; s < steps; s++) {
          const f0 = s / steps;
          const f1 = (s + 1) / steps;
          const v0 = latLngToVec3(
            lat1 + (lat2 - lat1) * f0,
            lng1 + (lng2 - lng1) * f0,
            radius
          );
          const v1 = latLngToVec3(
            lat1 + (lat2 - lat1) * f1,
            lng1 + (lng2 - lng1) * f1,
            radius
          );
          verts.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2]);
        }
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  return geom;
}

/**
 * Builds a 100 km geodesic circle outline + subtle translucent disc on the sphere surface around (lat, lng)
 */
export function buildGeodesicCircle(
  centerLat: number,
  centerLng: number,
  radiusKm: number,
  sphereRadius = 1.0,
  segments = 64
): { ringGeo: THREE.BufferGeometry; discGeo: THREE.BufferGeometry } {
  const centerV = latLngToVec3(centerLat, centerLng, sphereRadius);
  const ringPts: [number, number, number][] = [];

  for (let i = 0; i <= segments; i++) {
    const brg = (i / segments) * Math.PI * 2;
    const p = stepLatLng(centerLat, centerLng, brg, radiusKm);
    ringPts.push(latLngToVec3(p.lat, p.lng, sphereRadius));
  }

  const lineVerts: number[] = [];
  const discVerts: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = ringPts[i];
    const b = ringPts[i + 1];
    // Crisp surveyor dashed circle (3 segments on, 1 segment gap)
    if (i % 4 !== 3) {
      lineVerts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    discVerts.push(
      centerV[0], centerV[1], centerV[2],
      a[0], a[1], a[2],
      b[0], b[1], b[2]
    );
  }

  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(lineVerts, 3)
  );

  const discGeo = new THREE.BufferGeometry();
  discGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(discVerts, 3)
  );
  return { ringGeo, discGeo };
}

/**
 * Builds a dynamic zoom-scaled surface ribbon geometry for trails & routes!
 * Each path sample emits a left & right vertex with `sideVec` attribute;
 * `createZoomScaledTrailMaterial` scales `sideVec * uHalfWidth` in the vertex shader
 * so the trail is ALWAYS much thinner than the 3D model and scales seamlessly with zoom!
 */
export function buildZoomScaledRibbonGeometry(
  pts: CompactPathPoint[],
  sphereRadius = 1.0
): THREE.BufferGeometry | null {
  if (!pts || pts.length < 2) return null;

  const spine: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    if (!cur || !Number.isFinite(cur.lat) || !Number.isFinite(cur.lng)) continue;

    if (spine.length > 0 && i > 0) {
      const prev = pts[i - 1];
      let dLng = cur.lng - prev.lng;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;
      const dLat = cur.lat - prev.lat;
      const degSpan = Math.hypot(dLng, dLat);
      if (degSpan < 1e-4) continue;

      const subSteps = Math.max(1, Math.ceil(degSpan / 0.8));
      for (let s = 1; s <= subSteps; s++) {
        const f = s / subSteps;
        const lat = prev.lat + dLat * f;
        let lng = prev.lng + dLng * f;
        if (lng > 180) lng -= 360;
        if (lng < -180) lng += 360;
        const [x, y, z] = latLngToVec3(lat, lng, sphereRadius);
        const nv = new THREE.Vector3(x, y, z);
        if (spine[spine.length - 1].distanceToSquared(nv) > 1e-9) {
          spine.push(nv);
        }
      }
    } else if (spine.length === 0) {
      const [x, y, z] = latLngToVec3(cur.lat, cur.lng, sphereRadius);
      spine.push(new THREE.Vector3(x, y, z));
    }
  }

  if (spine.length < 2) return null;

  const n = spine.length;
  const positions = new Float32Array(n * 2 * 3);
  const sideVecs = new Float32Array(n * 2 * 3);
  const indices: number[] = [];

  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const side = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const p = spine[i];
    normal.copy(p).normalize();
    if (i === 0) {
      tangent.subVectors(spine[1], spine[0]);
    } else if (i === n - 1) {
      tangent.subVectors(spine[n - 1], spine[n - 2]);
    } else {
      tangent.subVectors(spine[i + 1], spine[i - 1]);
    }
    if (tangent.lengthSq() < 1e-12) tangent.set(1, 0, 0);
    tangent.normalize();

    side.crossVectors(tangent, normal);
    if (side.lengthSq() < 1e-12) side.set(0, 1, 0);
    side.normalize();

    const base = i * 6;
    positions[base] = p.x;
    positions[base + 1] = p.y;
    positions[base + 2] = p.z;
    positions[base + 3] = p.x;
    positions[base + 4] = p.y;
    positions[base + 5] = p.z;

    sideVecs[base] = -side.x;
    sideVecs[base + 1] = -side.y;
    sideVecs[base + 2] = -side.z;
    sideVecs[base + 3] = side.x;
    sideVecs[base + 4] = side.y;
    sideVecs[base + 5] = side.z;

    if (i < n - 1) {
      const v0 = i * 2;
      const v1 = v0 + 1;
      const v2 = v0 + 2;
      const v3 = v0 + 3;
      indices.push(v0, v2, v1, v1, v2, v3);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("sideVec", new THREE.BufferAttribute(sideVecs, 3));
  geom.setIndex(indices);
  return geom;
}

export function createZoomScaledRibbonMaterial(
  hexColor: string | number,
  opacity = 0.92
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uOpacity: { value: opacity },
      uHalfWidth: { value: 0.00045 },
      uRadius: { value: 1.0 },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uHalfWidth;
      uniform float uRadius;
      attribute vec3 sideVec;
      void main() {
        vec3 displaced = normalize(position + sideVec * uHalfWidth) * uRadius;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(uColor, uOpacity);
      }
    `,
  });
}

export interface UnifiedRegionsMeshData {
  geometry: THREE.BufferGeometry;
  colorAttr: THREE.BufferAttribute;
  regionRanges: { start: number; count: number }[];
}

/**
 * Triangulates all atomic regions ONCE into a single unified BufferGeometry (1 draw call!)
 * with a dynamic per-vertex RGB color BufferAttribute so changing date or selection updates
 * the entire planet in <2ms with zero re-triangulation!
 */
export function buildUnifiedAtomicRegionsGeometry(
  regions: AtomicRegion[],
  radius: number,
  maxEdgeDeg = 2.0
): UnifiedRegionsMeshData {
  const perRegionGeos: THREE.BufferGeometry[] = new Array(regions.length);
  const regionRanges: { start: number; count: number }[] = new Array(
    regions.length
  );
  let totalVerts = 0;

  for (let i = 0; i < regions.length; i++) {
    const g = buildSphericalPolygonGeometry(regions[i].polys, radius, maxEdgeDeg);
    const count = g.getAttribute("position")?.count || 0;
    perRegionGeos[i] = g;
    regionRanges[i] = { start: totalVerts, count };
    totalVerts += count;
  }

  const posBuf = new Float32Array(totalVerts * 3);
  const normBuf = new Float32Array(totalVerts * 3);
  const colBuf = new Float32Array(totalVerts * 3);
  colBuf.fill(0.9); // warm parchment default

  for (let i = 0; i < regions.length; i++) {
    const g = perRegionGeos[i];
    const range = regionRanges[i];
    if (range.count > 0) {
      const pAttr = g.getAttribute("position") as THREE.BufferAttribute;
      const nAttr = g.getAttribute("normal") as THREE.BufferAttribute;
      posBuf.set(pAttr.array as Float32Array, range.start * 3);
      normBuf.set(nAttr.array as Float32Array, range.start * 3);
    }
    g.dispose();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(posBuf, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normBuf, 3));
  const colorAttr = new THREE.BufferAttribute(colBuf, 3);
  colorAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("color", colorAttr);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), radius);
  return { geometry, colorAttr, regionRanges };
}

const PRECOMPILED_MESH_MAGIC = 0x314d5750; // 'PWM1'

/**
 * Unpacks precompiled, deduplicated, GPU-ready `world-mesh.bin` in <5ms with
 * zero runtime earcut triangulation, zero trig projections, and zero redundant normal buffers.
 */
export function unpackPrecompiledWorldMesh(
  buf: ArrayBuffer
): {
  unifiedRegions: UnifiedRegionsMeshData;
  borderPools: SharedBorderPoolsData;
} | null {
  if (!buf || buf.byteLength < 32) return null;
  const header = new Uint32Array(buf, 0, 8);
  if (header[0] !== PRECOMPILED_MESH_MAGIC || header[1] !== 1) return null;

  const numRegions = header[2];
  const numVerts = header[3];
  const numTriIndices = header[4];
  const numCoastVerts = header[5];
  const numLandPosVerts = header[6];
  const numLandArcs = header[7];

  const expectedBytes =
    32 +
    numRegions * 8 +
    numLandArcs * 16 +
    numVerts * 12 +
    numTriIndices * 4 +
    numCoastVerts * 12 +
    numLandPosVerts * 12;
  if (buf.byteLength !== expectedBytes) return null;

  let offset = 32;
  const regRangesRaw = new Uint32Array(buf, offset, numRegions * 2);
  offset += numRegions * 8;
  const arcRangesRaw = new Int32Array(buf, offset, numLandArcs * 4);
  offset += numLandArcs * 16;
  const posBuf = new Float32Array(buf, offset, numVerts * 3);
  offset += numVerts * 12;
  const triIndices = new Uint32Array(buf, offset, numTriIndices);
  offset += numTriIndices * 4;
  const coastPosBuf = new Float32Array(buf, offset, numCoastVerts * 3);
  offset += numCoastVerts * 12;
  const landPosBuf = new Float32Array(buf, offset, numLandPosVerts * 3);

  const regionRanges: { start: number; count: number }[] = new Array(numRegions);
  for (let i = 0; i < numRegions; i++) {
    regionRanges[i] = {
      start: regRangesRaw[i * 2],
      count: regRangesRaw[i * 2 + 1],
    };
  }

  const landArcRanges: {
    left: number;
    right: number;
    startVert: number;
    vertCount: number;
  }[] = new Array(numLandArcs);
  for (let i = 0; i < numLandArcs; i++) {
    const b = i * 4;
    landArcRanges[i] = {
      left: arcRangesRaw[b],
      right: arcRangesRaw[b + 1],
      startVert: arcRangesRaw[b + 2],
      vertCount: arcRangesRaw[b + 3],
    };
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(posBuf, 3);
  geometry.setAttribute("position", posAttr);
  // Every vertex on the unit sphere has unit outward normal === position (saves 13 MB GPU/RAM)
  geometry.setAttribute("normal", posAttr);
  geometry.setIndex(new THREE.BufferAttribute(triIndices, 1));
  const colBuf = new Float32Array(numVerts * 3);
  colBuf.fill(0.9);
  const colorAttr = new THREE.BufferAttribute(colBuf, 3);
  colorAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("color", colorAttr);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.0);

  const coastGeometry = new THREE.BufferGeometry();
  coastGeometry.setAttribute("position", new THREE.BufferAttribute(coastPosBuf, 3));
  coastGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.0);

  return {
    unifiedRegions: { geometry, colorAttr, regionRanges },
    borderPools: {
      coastGeometry,
      landPositions: landPosBuf,
      landArcRanges,
      totalLandSegments: numLandPosVerts / 2,
    },
  };
}

export interface SharedBorderPoolsData {
  coastGeometry: THREE.BufferGeometry;
  landPositions: Float32Array;
  landArcRanges: {
    left: number;
    right: number;
    startVert: number;
    vertCount: number;
  }[];
  totalLandSegments: number;
}

/**
 * Projects all shared topological arcs ONCE onto `radius`:
 *  - `right === -1` -> single static coastline LineSegments BufferGeometry
 *  - `right >= 0`   -> shared land border vertex pool indexed dynamically whenever date changes!
 */
export function buildSharedBorderPools(
  arcs: SharedArc[],
  radius: number,
  maxStepDeg = 1.6
): SharedBorderPoolsData {
  const coastLines: number[][][] = [];
  const landPosArr: number[] = [];
  const landArcRanges: {
    left: number;
    right: number;
    startVert: number;
    vertCount: number;
  }[] = [];

  for (let i = 0; i < arcs.length; i++) {
    const arc = arcs[i];
    if (arc.coords.length < 2) continue;

    if (arc.right === -1) {
      if (!arc.isOpenOcean) {
        // Filter out tiny Natural Earth Admin-1 inland micro-slivers while preserving real inland seas & lakes
        let minLng = Infinity;
        let maxLng = -Infinity;
        let minLat = Infinity;
        let maxLat = -Infinity;
        for (let k = 0; k < arc.coords.length; k++) {
          const [x, y] = arc.coords[k];
          if (x < minLng) minLng = x;
          if (x > maxLng) maxLng = x;
          if (y < minLat) minLat = y;
          if (y > maxLat) maxLat = y;
        }
        if (Math.hypot(maxLng - minLng, maxLat - minLat) < 0.35) {
          continue;
        }
      }
      coastLines.push(arc.coords);
      continue;
    }

    const startVert = landPosArr.length / 3;
    for (let j = 0; j < arc.coords.length - 1; j++) {
      const [lng1, lat1] = arc.coords[j];
      const [lng2, lat2] = arc.coords[j + 1];
      const dLng = lng2 - lng1;
      if (Math.abs(dLng) > 180) continue;
      const dLat = lat2 - lat1;
      const distDeg = Math.hypot(dLng, dLat);
      const steps = Math.max(1, Math.ceil(distDeg / maxStepDeg));
      let prev = latLngToVec3(lat1, lng1, radius);
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const cur = latLngToVec3(lat1 + dLat * t, lng1 + dLng * t, radius);
        landPosArr.push(prev[0], prev[1], prev[2], cur[0], cur[1], cur[2]);
        prev = cur;
      }
    }
    const vertCount = landPosArr.length / 3 - startVert;
    if (vertCount > 0) {
      landArcRanges.push({
        left: arc.left,
        right: arc.right,
        startVert,
        vertCount,
      });
    }
  }

  const coastGeometry = buildSphericalPolylineGeometry(coastLines, radius);

  return {
    coastGeometry,
    landPositions: new Float32Array(landPosArr),
    landArcRanges,
    totalLandSegments: landPosArr.length / 6,
  };
}

/**
 * Builds a visible ocean-blue waterway ribbon + shoreline bank outlines on the sphere
 * for an open maritime canal (Suez, Panama, Kiel) along its `[lng, lat]` waypoints.
 */
export function buildCanalChannelGeometry(
  waypoints: [number, number][],
  halfWidthKm = 14,
  radius = 1.0
): { waterGeo: THREE.BufferGeometry; banksGeo: THREE.BufferGeometry } {
  const spine: THREE.Vector3[] = [];
  for (let i = 0; i < waypoints.length; i++) {
    const [lng, lat] = waypoints[i];
    if (i > 0) {
      const [pLng, pLat] = waypoints[i - 1];
      const distDeg = Math.hypot(lng - pLng, lat - pLat);
      const steps = Math.max(1, Math.ceil(distDeg / 0.12));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const [x, y, z] = latLngToVec3(
          pLat + (lat - pLat) * t,
          pLng + (lng - pLng) * t,
          radius
        );
        spine.push(new THREE.Vector3(x, y, z));
      }
    } else {
      const [x, y, z] = latLngToVec3(lat, lng, radius);
      spine.push(new THREE.Vector3(x, y, z));
    }
  }

  const waterVerts: number[] = [];
  const waterNorms: number[] = [];
  const bankVerts: number[] = [];
  if (spine.length >= 2) {
    const halfWidthRad = halfWidthKm / 6371.0;
    const leftPts: THREE.Vector3[] = [];
    const rightPts: THREE.Vector3[] = [];
    const normal = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();

    for (let i = 0; i < spine.length; i++) {
      const p = spine[i];
      normal.copy(p).normalize();
      if (i === 0) tangent.subVectors(spine[1], spine[0]);
      else if (i === spine.length - 1) tangent.subVectors(spine[i], spine[i - 1]);
      else tangent.subVectors(spine[i + 1], spine[i - 1]);
      if (tangent.lengthSq() < 1e-12) tangent.set(0, 1, 0);
      tangent.normalize();
      side.crossVectors(tangent, normal).normalize();

      const lp = p.clone().addScaledVector(side, -halfWidthRad).normalize().multiplyScalar(radius);
      const rp = p.clone().addScaledVector(side, halfWidthRad).normalize().multiplyScalar(radius);
      leftPts.push(lp);
      rightPts.push(rp);
    }

    const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
      for (const v of [a, b, c]) {
        waterVerts.push(v.x, v.y, v.z);
        const l = v.length() || 1;
        waterNorms.push(v.x / l, v.y / l, v.z / l);
      }
    };

    for (let i = 0; i < spine.length - 1; i++) {
      const l0 = leftPts[i];
      const r0 = rightPts[i];
      const l1 = leftPts[i + 1];
      const r1 = rightPts[i + 1];
      pushTri(l0, r0, l1);
      pushTri(r0, r1, l1);
      bankVerts.push(l0.x, l0.y, l0.z, l1.x, l1.y, l1.z);
      bankVerts.push(r0.x, r0.y, r0.z, r1.x, r1.y, r1.z);
    }
  }

  const waterGeo = new THREE.BufferGeometry();
  waterGeo.setAttribute("position", new THREE.Float32BufferAttribute(waterVerts, 3));
  waterGeo.setAttribute("normal", new THREE.Float32BufferAttribute(waterNorms, 3));

  const banksGeo = new THREE.BufferGeometry();
  banksGeo.setAttribute("position", new THREE.Float32BufferAttribute(bankVerts, 3));
  return { waterGeo, banksGeo };
}
