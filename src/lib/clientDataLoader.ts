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
  version: string;
  meshBuffer: ArrayBuffer | null;
}

interface WorldManifest {
  version: string;
  schemaVersion: number;
  files?: {
    topology?: string;
    timeline?: string;
    meta?: string;
    mesh?: string;
  };
}

interface CachedBundleRecord {
  version: string;
  savedAt: number;
  topo: RawTopologyBundle;
  timeline: RawTimelineBundle;
  meta: RawMetaBundle;
  meshBuffer: ArrayBuffer | null;
}

const IDB_NAME = "peregrinu_world_cache_v1";
const IDB_STORE = "bundles";
const IDB_KEY = "world_v3";

let cachedPromise: Promise<LoadedClientWorld> | null = null;
let loadedWorldInstance: LoadedClientWorld | null = null;

function openBundleDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetBundle(): Promise<CachedBundleRecord | null> {
  const db = await openBundleDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as CachedBundleRecord) || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbPutBundle(rec: CachedBundleRecord): Promise<void> {
  const db = await openBundleDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      store.put(rec, IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function fetchManifest(forceReload: boolean): Promise<WorldManifest | null> {
  try {
    const res = await fetch("/data/world-manifest.json", {
      cache: forceReload ? "reload" : "no-cache",
    });
    if (!res.ok) return null;
    return (await res.json()) as WorldManifest;
  } catch {
    return null;
  }
}

async function fetchCompiledBundles(
  version: string,
  forceReload: boolean,
  hasMeshFile = true
): Promise<CachedBundleRecord> {
  const vq = version ? `?v=${encodeURIComponent(version)}` : "";
  const opts: RequestInit = {
    cache: forceReload ? "reload" : version ? "force-cache" : "default",
  };

  const [topoRes, tlRes, metaRes, meshRes] = await Promise.all([
    fetch(`/data/world-topology.json${vq}`, opts),
    fetch(`/data/world-timeline.json${vq}`, opts),
    fetch(`/data/world-meta.json${vq}`, opts),
    hasMeshFile ? fetch(`/data/world-mesh.bin${vq}`, opts) : Promise.resolve(null),
  ]);

  if (!topoRes.ok || !tlRes.ok || !metaRes.ok) {
    throw new Error("Failed to load compiled world bundles");
  }

  const [topo, timeline, meta, meshBuffer] = await Promise.all([
    topoRes.json() as Promise<RawTopologyBundle>,
    tlRes.json() as Promise<RawTimelineBundle>,
    metaRes.json() as Promise<RawMetaBundle>,
    meshRes && meshRes.ok ? meshRes.arrayBuffer() : Promise.resolve(null),
  ]);

  return {
    version: version || "unversioned",
    savedAt: Date.now(),
    topo,
    timeline,
    meta,
    meshBuffer,
  };
}

function hydrateWorld(rec: CachedBundleRecord): LoadedClientWorld {
  const world = new WorldModel(rec.topo, rec.timeline, rec.meta);
  const seaRouter = new MaritimeRouter(world);
  const loaded = {
    world,
    seaRouter,
    version: rec.version,
    meshBuffer: rec.meshBuffer ?? null,
  };
  loadedWorldInstance = loaded;
  return loaded;
}

export function getLoadedClientWorld(): LoadedClientWorld | null {
  return loadedWorldInstance;
}

/**
 * Local-first, non-blocking world loader:
 * 1. Hydrates instantly from IndexedDB if version matches `/data/world-manifest.json`
 *    (or immediately returns local IndexedDB cache offline / if manifest matches).
 * 2. Otherwise fetches precompiled & gzipped immutable bundles (`/data/world-*.json`
 *    and precompiled `world-mesh.bin?v=<hash>`) and persists them to IndexedDB
 *    for near-zero-latency future visits across days.
 */
export function loadClientWorld(forceReload = false): Promise<LoadedClientWorld> {
  if (!forceReload && cachedPromise) {
    return cachedPromise;
  }

  cachedPromise = (async () => {
    const [cached, manifest] = await Promise.all([
      forceReload ? Promise.resolve(null) : idbGetBundle(),
      fetchManifest(forceReload),
    ]);

    const targetVersion = manifest?.version || cached?.version || "";
    const expectsMesh = manifest?.files ? Boolean(manifest.files.mesh) : true;

    if (
      !forceReload &&
      cached &&
      (!manifest?.version || cached.version === manifest.version) &&
      (!expectsMesh || Boolean(cached.meshBuffer))
    ) {
      return hydrateWorld(cached);
    }

    const fresh = await fetchCompiledBundles(
      targetVersion,
      forceReload,
      expectsMesh
    );
    // Persist to IndexedDB asynchronously without blocking gameplay startup
    void idbPutBundle(fresh);
    return hydrateWorld(fresh);
  })().catch((err) => {
    cachedPromise = null;
    throw err;
  });

  return cachedPromise;
}
