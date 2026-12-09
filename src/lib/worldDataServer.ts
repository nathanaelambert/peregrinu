import fs from "fs";
import path from "path";
import { TerrainNavData } from "./seaRouter";
import { SpaceTimeSolver, WorldMetaData } from "./solver";
import { PhysicalLandDataset, TerritorySlice } from "./types";

declare global {
  // eslint-disable-next-line no-var
  var __peregrinuSolver: SpaceTimeSolver | undefined;
  // eslint-disable-next-line no-var
  var __peregrinuWorldMeta: WorldMetaData | undefined;
  // eslint-disable-next-line no-var
  var __peregrinuDataSig: string | undefined;
}

export function getServerSolver(): {
  solver: SpaceTimeSolver;
  meta: WorldMetaData;
} {
  const dataDir = path.join(process.cwd(), "public", "data");
  const metaPath = path.join(dataDir, "world-meta.json");
  const navPath = path.join(dataDir, "terrain-nav.json");
  const bordersPath = path.join(dataDir, "borders.json");
  const landPath = path.join(dataDir, "land-physical.json");

  const sig = [
    fs.statSync(metaPath).mtimeMs,
    fs.statSync(navPath).mtimeMs,
    fs.statSync(bordersPath).mtimeMs,
  ].join(":");

  if (
    globalThis.__peregrinuSolver &&
    globalThis.__peregrinuSolver instanceof SpaceTimeSolver &&
    globalThis.__peregrinuWorldMeta &&
    globalThis.__peregrinuDataSig === sig
  ) {
    return {
      solver: globalThis.__peregrinuSolver,
      meta: globalThis.__peregrinuWorldMeta,
    };
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as WorldMetaData;
  const nav = JSON.parse(fs.readFileSync(navPath, "utf8")) as TerrainNavData;
  const bordersJson = JSON.parse(fs.readFileSync(bordersPath, "utf8")) as {
    slices: TerritorySlice[];
  };
  const landJson = JSON.parse(
    fs.readFileSync(landPath, "utf8")
  ) as PhysicalLandDataset;

  const solver = new SpaceTimeSolver(
    meta,
    nav,
    bordersJson.slices,
    landJson.lands
  );

  globalThis.__peregrinuWorldMeta = meta;
  globalThis.__peregrinuSolver = solver;
  globalThis.__peregrinuDataSig = sig;
  return { solver, meta };
}
