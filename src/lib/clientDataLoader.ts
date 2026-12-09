import { MaritimeRouter } from "./seaRouter";
import {
  RawMetaBundle,
  RawTimelineBundle,
  RawTopologyBundle,
} from "./types";
import { WorldModel } from "./worldModel";

export interface LoadedClientWorld {
  world: WorldModel;
  seaRouter: MaritimeRouter;
}

let cachedPromise: Promise<LoadedClientWorld> | null = null;

export function loadClientWorld(forceReload = false): Promise<LoadedClientWorld> {
  if (!forceReload && cachedPromise) {
    return cachedPromise;
  }

  const opts: RequestInit = { cache: "no-store" };
  cachedPromise = (async () => {
    const [topoRes, tlRes, metaRes] = await Promise.all([
      fetch("/data/world-topology.json", opts),
      fetch("/data/world-timeline.json", opts),
      fetch("/data/world-meta.json", opts),
    ]);

    if (!topoRes.ok || !tlRes.ok || !metaRes.ok) {
      throw new Error("Failed to load compiled world bundles");
    }

    const [topo, timeline, meta] = await Promise.all([
      topoRes.json() as Promise<RawTopologyBundle>,
      tlRes.json() as Promise<RawTimelineBundle>,
      metaRes.json() as Promise<RawMetaBundle>,
    ]);

    const world = new WorldModel(topo, timeline, meta);
    const seaRouter = new MaritimeRouter(world);
    return { world, seaRouter };
  })();

  return cachedPromise;
}
