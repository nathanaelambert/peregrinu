#!/usr/bin/env node
/**
 * Precompiles `public/data/world-topology.json` into a deduplicated, indexed,
 * GPU-ready spherical mesh binary `public/data/world-mesh.bin` and updates
 * `public/data/world-manifest.json`.
 *
 * Eliminates runtime earcut triangulation, recursive triangle subdivision,
 * per-vertex trigonometric projection, and duplicate normal buffers on clients.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import earcut from "earcut";

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, "public", "data");
const TOPO_PATH = path.join(DATA_DIR, "world-topology.json");
const TIMELINE_PATH = path.join(DATA_DIR, "world-timeline.json");
const META_PATH = path.join(DATA_DIR, "world-meta.json");
const MESH_PATH = path.join(DATA_DIR, "world-mesh.bin");
const MANIFEST_PATH = path.join(DATA_DIR, "world-manifest.json");

const MAP_SURFACE_R = 1.0;
const REGION_MAX_EDGE_DEG = 2.0;
const LAND_BORDER_MAX_STEP_DEG = 1.6;
const COAST_MAX_STEP_DEG = 0.6;
const COAST_INLINE_THRESH = 0.65;

function decodeDeltaCoords(flat, scale, originLng, originLat) {
  const out = [];
  if (!flat || flat.length < 2) return out;
  let qx = flat[0];
  let qy = flat[1];
  out.push([originLng + qx * scale, originLat + qy * scale]);
  for (let i = 2; i + 1 < flat.length; i += 2) {
    qx += flat[i];
    qy += flat[i + 1];
    out.push([originLng + qx * scale, originLat + qy * scale]);
  }
  return out;
}

function latLngToVec3Tuple(lat, lng, radius) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  const sinPhi = Math.sin(phi);
  return [
    -(radius * sinPhi * Math.cos(theta)),
    radius * Math.cos(phi),
    radius * sinPhi * Math.sin(theta),
  ];
}

function buildPrecompileRegions(regions) {
  const regionVertRanges = new Uint32Array(regions.length * 2);
  const posList = [];
  const triList = [];
  const maxEdgeSq = REGION_MAX_EDGE_DEG * REGION_MAX_EDGE_DEG;
  const maxDepth = 10;

  let curRegionVertMap = new Map();
  let totalVerts = 0;

  const getOrAddVert = (lng, lat) => {
    // Key rounded cleanly at 1e-6 deg so exact shared bisected midpoints inside the region deduplicate!
    const qx = Math.round(lng * 1e6);
    const qy = Math.round(lat * 1e6);
    const key = `${qx},${qy}`;
    const existing = curRegionVertMap.get(key);
    if (existing !== undefined) return existing;
    const [vx, vy, vz] = latLngToVec3Tuple(lat, lng, MAP_SURFACE_R);
    const idx = totalVerts++;
    curRegionVertMap.set(key, idx);
    posList.push(vx, vy, vz);
    return idx;
  };

  const emitSubdividedTriangle = (ax, ay, bx, by, cx, cy, depth) => {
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

    const ia = getOrAddVert(ax, ay);
    const ib = getOrAddVert(bx, by);
    const ic = getOrAddVert(cx, cy);
    if (ia === ib || ib === ic || ic === ia) return;

    const a3 = ia * 3;
    const b3 = ib * 3;
    const c3 = ic * 3;
    const ax3 = posList[a3],
      ay3 = posList[a3 + 1],
      az3 = posList[a3 + 2];
    const e1x = posList[b3] - ax3;
    const e1y = posList[b3 + 1] - ay3;
    const e1z = posList[b3 + 2] - az3;
    const e2x = posList[c3] - ax3;
    const e2y = posList[c3 + 1] - ay3;
    const e2z = posList[c3 + 2] - az3;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const dotOut = nx * ax3 + ny * ay3 + nz * az3;

    if (dotOut >= 0) {
      triList.push(ia, ib, ic);
    } else {
      triList.push(ia, ic, ib);
    }
  };

  for (let rIdx = 0; rIdx < regions.length; rIdx++) {
    const regStart = totalVerts;
    curRegionVertMap = new Map();
    const polygons = regions[rIdx].polys;

    for (let p = 0; p < polygons.length; p++) {
      const poly = polygons[p];
      if (!poly || poly.length === 0 || poly[0].length < 3) continue;

      const flatCoords = [];
      const holeIndices = [];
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

    regionVertRanges[rIdx * 2] = regStart;
    regionVertRanges[rIdx * 2 + 1] = totalVerts - regStart;
  }

  return {
    regionVertRanges,
    posBuf: new Float32Array(posList),
    triIndices: new Uint32Array(triList),
    numVerts: totalVerts,
  };
}

function buildPrecompileBorders(arcs) {
  const coastPos = [];
  const landPos = [];
  const landArcRangesArr = [];

  for (let i = 0; i < arcs.length; i++) {
    const arc = arcs[i];
    if (arc.coords.length < 2) continue;

    if (arc.right === -1) {
      if (!arc.isOpenOcean) {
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

      const line = arc.coords;
      for (let k = 0; k < line.length - 1; k++) {
        const [lng1, lat1] = line[k];
        const [lng2, lat2] = line[k + 1];
        if (Math.abs(lng2 - lng1) > 160) continue;
        const dDeg = Math.hypot(lng2 - lng1, lat2 - lat1);
        if (dDeg <= COAST_INLINE_THRESH) {
          const v0 = latLngToVec3Tuple(lat1, lng1, MAP_SURFACE_R);
          const v1 = latLngToVec3Tuple(lat2, lng2, MAP_SURFACE_R);
          coastPos.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2]);
        } else {
          const steps = Math.ceil(dDeg / COAST_MAX_STEP_DEG);
          for (let s = 0; s < steps; s++) {
            const f0 = s / steps;
            const f1 = (s + 1) / steps;
            const v0 = latLngToVec3Tuple(
              lat1 + (lat2 - lat1) * f0,
              lng1 + (lng2 - lng1) * f0,
              MAP_SURFACE_R
            );
            const v1 = latLngToVec3Tuple(
              lat1 + (lat2 - lat1) * f1,
              lng1 + (lng2 - lng1) * f1,
              MAP_SURFACE_R
            );
            coastPos.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2]);
          }
        }
      }
      continue;
    }

    const startVert = landPos.length / 3;
    for (let j = 0; j < arc.coords.length - 1; j++) {
      const [lng1, lat1] = arc.coords[j];
      const [lng2, lat2] = arc.coords[j + 1];
      const dLng = lng2 - lng1;
      if (Math.abs(dLng) > 180) continue;
      const dLat = lat2 - lat1;
      const distDeg = Math.hypot(dLng, dLat);
      const steps = Math.max(1, Math.ceil(distDeg / LAND_BORDER_MAX_STEP_DEG));
      let prev = latLngToVec3Tuple(lat1, lng1, MAP_SURFACE_R);
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const cur = latLngToVec3Tuple(lat1 + dLat * t, lng1 + dLng * t, MAP_SURFACE_R);
        landPos.push(prev[0], prev[1], prev[2], cur[0], cur[1], cur[2]);
        prev = cur;
      }
    }
    const vertCount = landPos.length / 3 - startVert;
    if (vertCount > 0) {
      landArcRangesArr.push(arc.left, arc.right, startVert, vertCount);
    }
  }

  return {
    coastPosBuf: new Float32Array(coastPos),
    landPosBuf: new Float32Array(landPos),
    landArcRanges: new Int32Array(landArcRangesArr),
  };
}

function main() {
  const t0 = performance.now();
  const topo = JSON.parse(fs.readFileSync(TOPO_PATH, "utf8"));
  const scale = topo.scale;
  const [originLng, originLat] = topo.origin;

  const regions = topo.regions.map((r) => ({
    id: r.id,
    polys: r.polys.map((poly) =>
      poly.map((ring) => decodeDeltaCoords(ring, scale, originLng, originLat))
    ),
  }));

  const arcs = topo.arcs.map((enc, idx) => ({
    coords: decodeDeltaCoords(enc, scale, originLng, originLat),
    left: topo.arcMeta[idx * 3],
    right: topo.arcMeta[idx * 3 + 1],
    isOpenOcean: topo.arcMeta[idx * 3 + 2] === 1,
  }));

  const regMesh = buildPrecompileRegions(regions);
  const borderMesh = buildPrecompileBorders(arcs);

  const header = new Uint32Array([
    0x314d5750, // 'PWM1'
    1,
    regions.length,
    regMesh.numVerts,
    regMesh.triIndices.length,
    borderMesh.coastPosBuf.length / 3,
    borderMesh.landPosBuf.length / 3,
    borderMesh.landArcRanges.length / 4,
  ]);

  const chunks = [
    Buffer.from(header.buffer, header.byteOffset, header.byteLength),
    Buffer.from(
      regMesh.regionVertRanges.buffer,
      regMesh.regionVertRanges.byteOffset,
      regMesh.regionVertRanges.byteLength
    ),
    Buffer.from(
      borderMesh.landArcRanges.buffer,
      borderMesh.landArcRanges.byteOffset,
      borderMesh.landArcRanges.byteLength
    ),
    Buffer.from(
      regMesh.posBuf.buffer,
      regMesh.posBuf.byteOffset,
      regMesh.posBuf.byteLength
    ),
    Buffer.from(
      regMesh.triIndices.buffer,
      regMesh.triIndices.byteOffset,
      regMesh.triIndices.byteLength
    ),
    Buffer.from(
      borderMesh.coastPosBuf.buffer,
      borderMesh.coastPosBuf.byteOffset,
      borderMesh.coastPosBuf.byteLength
    ),
    Buffer.from(
      borderMesh.landPosBuf.buffer,
      borderMesh.landPosBuf.byteOffset,
      borderMesh.landPosBuf.byteLength
    ),
  ];

  const outBuf = Buffer.concat(chunks);
  fs.writeFileSync(MESH_PATH, outBuf);
  const meshGz = zlib.gzipSync(outBuf, { level: 6 });

  const topoBytes = fs.readFileSync(TOPO_PATH);
  const tlBytes = fs.readFileSync(TIMELINE_PATH);
  const metaBytes = fs.readFileSync(META_PATH);

  const hash = crypto.createHash("sha256");
  hash.update(topoBytes);
  hash.update(tlBytes);
  hash.update(metaBytes);
  hash.update(outBuf);

  const totalRawBytes =
    topoBytes.length + tlBytes.length + metaBytes.length + outBuf.length;
  const totalGzipBytes =
    zlib.gzipSync(topoBytes, { level: 6 }).length +
    zlib.gzipSync(tlBytes, { level: 6 }).length +
    zlib.gzipSync(metaBytes, { level: 6 }).length +
    meshGz.length;

  const manifest = {
    version: hash.hexdigest ? hash.hexdigest() : hash.digest("hex").slice(0, 12),
    schemaVersion: 3,
    totalRawBytes,
    totalGzipBytes,
    files: {
      topology: "world-topology.json",
      timeline: "world-timeline.json",
      meta: "world-meta.json",
      mesh: "world-mesh.bin",
    },
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest));

  const elapsed = (performance.now() - t0).toFixed(0);
  console.log(
    `Precompiled world-mesh.bin in ${elapsed}ms: ${regMesh.numVerts} unique verts (${regMesh.triIndices.length} tri indices), ${(outBuf.length / 1048576).toFixed(2)} MB raw (${(meshGz.length / 1048576).toFixed(2)} MB gzipped). Manifest version=${manifest.version}`
  );
}

main();
