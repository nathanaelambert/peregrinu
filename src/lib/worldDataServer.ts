import fs from "fs";
import path from "path";
import { SpaceTimeSolver } from "./solver";
import {
  RawMetaBundle,
  RawTimelineBundle,
  RawTopologyBundle,
} from "./types";
import { WorldModel } from "./worldModel";

declare global {
  // eslint-disable-next-line no-var
  var __peregrinuSolverV2: SpaceTimeSolver | undefined;
  // eslint-disable-next-line no-var
  var __peregrinuWorldV2: WorldModel | undefined;
  // eslint-disable-next-line no-var
  var __peregrinuDataSigV2: string | undefined;
}

export function getServerSolver(): {
  solver: SpaceTimeSolver;
  world: WorldModel;
} {
  const dataDir = path.join(process.cwd(), "public", "data");
  const topoPath = path.join(dataDir, "world-topology.json");
  const tlPath = path.join(dataDir, "world-timeline.json");
  const metaPath = path.join(dataDir, "world-meta.json");

  const sig = [
    fs.statSync(topoPath).mtimeMs,
    fs.statSync(tlPath).mtimeMs,
    fs.statSync(metaPath).mtimeMs,
  ].join(":");

  if (
    globalThis.__peregrinuSolverV2 &&
    globalThis.__peregrinuSolverV2 instanceof SpaceTimeSolver &&
    globalThis.__peregrinuWorldV2 &&
    globalThis.__peregrinuWorldV2 instanceof WorldModel &&
    globalThis.__peregrinuDataSigV2 === sig
  ) {
    return {
      solver: globalThis.__peregrinuSolverV2,
      world: globalThis.__peregrinuWorldV2,
    };
  }

  const topo = JSON.parse(fs.readFileSync(topoPath, "utf8")) as RawTopologyBundle;
  const timeline = JSON.parse(fs.readFileSync(tlPath, "utf8")) as RawTimelineBundle;
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as RawMetaBundle;

  const world = new WorldModel(topo, timeline, meta);
  const solver = new SpaceTimeSolver(world);

  globalThis.__peregrinuWorldV2 = world;
  globalThis.__peregrinuSolverV2 = solver;
  globalThis.__peregrinuDataSigV2 = sig;
  return { solver, world };
}
