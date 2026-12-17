"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Layers,
  Paintbrush,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import Globe3D, { LivePawnSync } from "@/components/Globe3D";
import { loadClientWorld, LoadedClientWorld } from "@/lib/clientDataLoader";
import { formatAtlasDate, isoToJdn, jdnToIso } from "@/lib/geography";

interface EditorPolity {
  id: number;
  qid: string;
  name: string;
  color: string;
  wikipediaUrl: string;
  confidence: string;
}

interface EditorEventRow {
  id: number;
  date: string;
  jdn: number;
  kind: string;
  title: string;
  summary: string;
  wikipediaUrl: string | null;
  confidence: string;
  transferCount: number;
}

interface AssertionReport {
  total: number;
  passed: number;
  failed: {
    id: number;
    cityName: string;
    checkDate: string;
    expectedQid: string | null;
    actualQid: string | null;
    actualName: string | null;
    note: string;
  }[];
}

interface EditorStats {
  regionCount: number;
  arcCount: number;
  polityCount: number;
  eventCount: number;
  cityCount: number;
  canalCount: number;
}

const DATE_PRESETS = [
  { label: "1789", date: "1789-01-01" },
  { label: "1815", date: "1815-06-09" },
  { label: "1914", date: "1914-06-28" },
  { label: "1917", date: "1917-06-01" },
  { label: "1941", date: "1941-09-01" },
  { label: "1960", date: "1960-12-01" },
  { label: "1991", date: "1991-12-26" },
  { label: "2025", date: "2025-01-01" },
];

const CAMERA_BOOKMARKS = [
  { id: "europe", label: "Europe", lat: 49.5, lng: 14.0, dist: 1.48 },
  { id: "africa", label: "Africa", lat: 8.0, lng: 14.0, dist: 1.95 },
  { id: "asia", label: "Asia", lat: 34.0, lng: 102.0, dist: 2.05 },
  { id: "americas", label: "Americas", lat: 22.0, lng: -84.0, dist: 2.15 },
];

const EVENT_KINDS = [
  "border_adjustment",
  "occupation",
  "liberation",
  "treaty",
  "war",
  "independence",
  "annexation",
  "dissolution",
  "unification",
  "regime_change",
  "colonization",
];

export default function AtlasEditorPage() {
  const [loaded, setLoaded] = useState<LoadedClientWorld | null>(null);
  const [stats, setStats] = useState<EditorStats | null>(null);
  const [polities, setPolities] = useState<EditorPolity[]>([]);
  const [events, setEvents] = useState<EditorEventRow[]>([]);
  const [assertions, setAssertions] = useState<AssertionReport | null>(null);

  const [inspectDate, setInspectDate] = useState<string>("1941-09-01");
  const [showRegionBorders, setShowRegionBorders] = useState<boolean>(true);
  const [paintByCountry, setPaintByCountry] = useState<boolean>(false);
  const [selectedRegionIds, setSelectedRegionIds] = useState<Set<number>>(
    () => new Set()
  );

  // Event Browser & Authoring Form
  const [eventQuery, setEventQuery] = useState<string>("");
  const [activeEventId, setActiveEventId] = useState<number | null>(null);
  const [formDate, setFormDate] = useState<string>("1941-09-01");
  const [formKind, setFormKind] = useState<string>("border_adjustment");
  const [formTitle, setFormTitle] = useState<string>("");
  const [formWikiUrl, setFormWikiUrl] = useState<string>("");
  const [formPolityId, setFormPolityId] = useState<string>("");

  const [busy, setBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [cameraFrameSignal, setCameraFrameSignal] = useState<{
    seq: number;
    lat: number;
    lng: number;
    dist?: number;
  }>({ seq: 1, lat: 49.5, lng: 14.0, dist: 1.48 });

  const livePawnRef = useRef<LivePawnSync>({
    lat: 49.5,
    lng: 14.0,
    bearingRad: 0,
    pawnState: "stagecoach",
    speedRatio: 0,
    altitudeOut: 0.48,
  });

  const currentJdn = useMemo(() => {
    return /^\d{4}-\d{2}-\d{2}$/.test(inspectDate)
      ? isoToJdn(inspectDate)
      : isoToJdn("1941-09-01");
  }, [inspectDate]);

  const fetchEditorMeta = useCallback(async () => {
    const res = await fetch("/api/editor", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load editor data");
    setStats(data.stats || null);
    setPolities(data.polities || []);
    setEvents(data.events || []);
    setAssertions(data.assertions || null);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const qDate = sp.get("date");
      if (qDate && /^\d{4}-\d{2}-\d{2}$/.test(qDate)) {
        setInspectDate(qDate);
        setFormDate(qDate);
      }
      const qLat = Number(sp.get("lat"));
      const qLng = Number(sp.get("lng"));
      const qDist = Number(sp.get("dist"));
      if (Number.isFinite(qLat) && Number.isFinite(qLng) && sp.has("lat") && sp.has("lng")) {
        setCameraFrameSignal((s) => ({
          seq: s.seq + 1,
          lat: qLat,
          lng: qLng,
          dist: Number.isFinite(qDist) && qDist > 1.0 ? qDist : 1.25,
        }));
      }
    }
    Promise.all([loadClientWorld(), fetchEditorMeta()])
      .then(([w]) => setLoaded(w))
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : "Failed to initialize editor");
      });
  }, [fetchEditorMeta]);

  const filteredEvents = useMemo(() => {
    const q = eventQuery.trim().toLowerCase();
    if (!q) return events;
    return events.filter(
      (ev) =>
        ev.title.toLowerCase().includes(q) ||
        ev.date.includes(q) ||
        ev.kind.toLowerCase().includes(q)
    );
  }, [events, eventQuery]);

  const handleRegionClick = useCallback(
    (regionId: number) => {
      if (!loaded) return;
      const wm = loaded.world;
      if (paintByCountry) {
        const owners = wm.getOwnersAtJdn(currentJdn);
        const ownerPid = owners[regionId];
        if (ownerPid > 0) {
          const allIds = wm.getPolityRegionIdsAt(ownerPid, currentJdn);
          setSelectedRegionIds((prev) => {
            const next = new Set(prev);
            const allSelected = allIds.every((id) => next.has(id));
            for (const id of allIds) {
              if (allSelected) next.delete(id);
              else next.add(id);
            }
            return next;
          });
          return;
        }
      }
      setSelectedRegionIds((prev) => {
        const next = new Set(prev);
        if (next.has(regionId)) next.delete(regionId);
        else next.add(regionId);
        return next;
      });
    },
    [loaded, paintByCountry, currentJdn]
  );

  const handleSelectEventRow = async (ev: EditorEventRow) => {
    setActiveEventId(ev.id);
    setInspectDate(ev.date);
    setFormDate(ev.date);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/editor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get_event_transfers", eventId: ev.id }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.transfers)) {
        const rids = new Set<number>(
          data.transfers.map((t: { regionId: number }) => t.regionId)
        );
        setSelectedRegionIds(rids);
        if (loaded && rids.size > 0) {
          const frame = loaded.world.computeRegionSetCameraFrame(rids);
          if (frame) {
            setCameraFrameSignal((s) => ({
              seq: s.seq + 1,
              lat: frame.centerLat,
              lng: frame.centerLng,
              dist: frame.cameraDist,
            }));
          }
        }
      }
    } catch {
      // Ignore transient error
    }
  };

  const handleSaveNewEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/editor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_event",
          date: formDate,
          kind: formKind,
          title: formTitle,
          wikipediaUrl: formWikiUrl,
          toPolityId: formPolityId ? Number(formPolityId) : null,
          regionIds: Array.from(selectedRegionIds),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save event");
      setAssertions(data.assertions || null);
      setStatusMsg(
        `Saved event #${data.eventId} (${data.transferCount} regions) into data/peregrinu.db. Click Export Static Bundles to update runtime.`
      );
      setFormTitle("");
      setSelectedRegionIds(new Set());
      await fetchEditorMeta();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save event");
    } finally {
      setBusy(false);
    }
  };

  const handleApplyToExistingEvent = async () => {
    if (activeEventId === null || selectedRegionIds.size === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/editor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_event_transfers",
          eventId: activeEventId,
          toPolityId: formPolityId ? Number(formPolityId) : null,
          regionIds: Array.from(selectedRegionIds),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update event");
      setAssertions(data.assertions || null);
      setStatusMsg(
        `Updated ${data.transferCount} region transfers on event #${activeEventId}.`
      );
      await fetchEditorMeta();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update event");
    } finally {
      setBusy(false);
    }
  };

  const handleExportBundles = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg("Compiling SQLite DB into static runtime bundles...");
    try {
      const res = await fetch("/api/editor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "export_bundles" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Bundle export failed");
      const fresh = await loadClientWorld(true);
      setLoaded(fresh);
      setStatusMsg("Exported & reloaded fresh world-topology/timeline/meta bundles!");
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRunAssertions = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/editor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_assertions" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Assertion run failed");
      setAssertions(data.assertions || null);
      setStatusMsg(
        `Fact-check complete: ${data.assertions.passed}/${data.assertions.total} assertions passed.`
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Assertion run failed");
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) {
    return (
      <div
        id="editor-loading-screen"
        className="fixed inset-0 w-full h-full flex items-center justify-center"
      >
        <div className="atlas-paper px-8 py-6 text-center">
          <div className="w-7 h-7 border-2 border-[#8b261d] border-t-transparent animate-spin mx-auto mb-3" />
          <div className="font-serif-atlas text-xl font-bold text-[#23170e]">
            Loading Historical Atlas Editor...
          </div>
          {errorMsg && (
            <div className="text-xs text-[#8b261d] mt-2">{errorMsg}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <main
      id="atlas-editor-root"
      className="fixed inset-0 w-full h-full overflow-hidden select-none"
    >
      <Globe3D
        world={loaded.world}
        currentJdn={currentJdn}
        mode="efficient"
        livePawnRef={livePawnRef}
        countryVisibilityMode="all_highlighted"
        selectedPolityId={null}
        playerPolityId={0}
        allowedEnclaveRegions={null}
        highlightedRegionIds={selectedRegionIds}
        showSubRegionOutlines={showRegionBorders}
        highlightedCityIds={new Set()}
        selectedCityId={null}
        currentCityId={null}
        isSettledInCity={false}
        selectedCityHasSmoke={false}
        startCityId={null}
        showStartPin={false}
        destCityId={null}
        showPawn3D={false}
        isPlayerSelected={false}
        liveTrail={[]}
        revealPaths={[]}
        selectedPathId={null}
        followPawn={false}
        onFollowChange={() => {}}
        cameraFrameSignal={cameraFrameSignal}
        onClickRegion={handleRegionClick}
      />

      {/* Top Editor Header & Date Bar */}
      <div
        id="editor-top-bar"
        className="pointer-events-none fixed top-2.5 inset-x-3 z-30 flex items-center justify-between gap-2"
      >
        <div
          id="editor-title-card"
          className="pointer-events-auto atlas-paper px-2.5 py-1.5 flex items-center gap-2 shrink-0"
        >
          <a
            id="editor-back-to-game-link"
            href="/"
            className="atlas-btn px-2 py-1 text-xs font-bold flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Atlas</span>
          </a>
          <div>
            <div className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-[#8b261d] font-bold">
              <Database className="w-3 h-3" />
              <span>SQLite Map Editor</span>
            </div>
            <div className="font-serif-atlas text-sm font-bold text-[#23170e] leading-tight whitespace-nowrap">
              {stats
                ? `${stats.regionCount.toLocaleString()} Regions · ${stats.eventCount} Events`
                : "data/peregrinu.db"}
            </div>
          </div>
        </div>

        {/* Date Picker + Presets + Camera Bookmarks */}
        <div
          id="editor-date-controls"
          className="pointer-events-auto atlas-paper px-2.5 py-1.5 flex items-center gap-1.5 min-w-0 overflow-x-auto"
        >
          <Calendar className="w-3.5 h-3.5 text-[#8b261d] shrink-0" />
          <input
            id="editor-date-input"
            type="date"
            min="1789-01-01"
            max="2025-12-31"
            value={inspectDate}
            onChange={(e) => setInspectDate(e.target.value)}
            className="bg-[#faf5e8] border border-[#6e5638] px-1.5 py-0.5 text-[11px] font-mono font-bold text-[#23170e]"
          />
          <span
            id="editor-formatted-date"
            className="font-serif-atlas text-xs font-bold text-[#23170e] whitespace-nowrap"
          >
            {formatAtlasDate(currentJdn)}
          </span>
          <div className="flex items-center gap-0.5">
            {DATE_PRESETS.map((p) => (
              <button
                key={p.date}
                id={`editor-preset-${p.label}`}
                type="button"
                onClick={() => setInspectDate(p.date)}
                className={`px-1.5 py-0.5 text-[10px] font-mono font-bold border cursor-pointer ${
                  inspectDate === p.date
                    ? "bg-[#8b261d] text-[#f9f3e5] border-[#4a110c]"
                    : "atlas-btn"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="h-4 w-px bg-[#856b49]/50 shrink-0" />
          <div className="flex items-center gap-0.5">
            {CAMERA_BOOKMARKS.map((bm) => (
              <button
                key={bm.id}
                id={`editor-camera-${bm.id}`}
                type="button"
                onClick={() =>
                  setCameraFrameSignal((s) => ({
                    seq: s.seq + 1,
                    lat: bm.lat,
                    lng: bm.lng,
                    dist: bm.dist,
                  }))
                }
                className="atlas-btn px-1.5 py-0.5 text-[10px] font-bold uppercase cursor-pointer"
              >
                {bm.label}
              </button>
            ))}
          </div>
        </div>

        {/* Assertions + Export Controls */}
        <div
          id="editor-export-controls"
          className="pointer-events-auto atlas-paper px-2.5 py-1.5 flex items-center gap-1.5 shrink-0"
        >
          {assertions && (
            <button
              id="editor-run-assertions-button"
              type="button"
              disabled={busy}
              onClick={handleRunAssertions}
              className={`px-2 py-1 text-[11px] font-bold border flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                assertions.failed.length === 0
                  ? "bg-[#2e5938]/15 border-[#2e5938] text-[#1e4626]"
                  : "bg-[#8b261d]/15 border-[#8b261d] text-[#8b261d]"
              }`}
              title="Re-run all SQLite historical fact assertions"
            >
              {assertions.failed.length === 0 ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5" />
              )}
              <span>
                Facts: {assertions.passed}/{assertions.total}
              </span>
            </button>
          )}
          <button
            id="editor-export-bundles-button"
            type="button"
            disabled={busy}
            onClick={handleExportBundles}
            className="atlas-btn-primary px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            {busy ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Export Bundles</span>
          </button>
        </div>
      </div>

      {/* Left Panel: Historical Events Browser */}
      <div
        id="editor-events-panel"
        className="pointer-events-auto fixed top-16 left-3 bottom-3 z-20 w-76 atlas-paper p-3 flex flex-col"
      >
        <div className="flex items-center justify-between border-b border-[#856b49]/50 pb-2 mb-2">
          <h2 className="font-serif-atlas text-base font-bold text-[#23170e]">
            Historical Events ({filteredEvents.length})
          </h2>
          <button
            id="editor-toggle-subregions-button"
            type="button"
            onClick={() => setShowRegionBorders((v) => !v)}
            className={`px-2 py-0.5 text-[10px] font-bold border flex items-center gap-1 cursor-pointer ${
              showRegionBorders
                ? "bg-[#1f4b66] text-[#f9f3e5] border-[#112d3f]"
                : "atlas-btn"
            }`}
          >
            <Layers className="w-3 h-3" />
            <span>Regions</span>
          </button>
        </div>

        <div className="relative mb-2">
          <Search className="w-3.5 h-3.5 text-[#7a644b] absolute left-2.5 top-2" />
          <input
            id="editor-event-search-input"
            type="text"
            value={eventQuery}
            onChange={(e) => setEventQuery(e.target.value)}
            placeholder="Filter by year, title, kind..."
            className="w-full bg-[#faf5e8] border border-[#856b49] pl-8 pr-2.5 py-1 text-xs text-[#23170e]"
          />
        </div>

        <div
          id="editor-events-list"
          className="flex-1 overflow-y-auto space-y-1 pr-1"
        >
          {filteredEvents.map((ev) => {
            const isSel = activeEventId === ev.id;
            return (
              <div
                key={ev.id}
                id={`editor-event-row-${ev.id}`}
                onClick={() => handleSelectEventRow(ev)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSelectEventRow(ev);
                }}
                className={`p-2 border text-xs cursor-pointer transition ${
                  isSel
                    ? "bg-[#e3d0a4] border-2 border-[#8b261d]"
                    : "bg-[#faf5e8]/90 border-[#856b49]/50 hover:border-[#59432a]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono font-bold text-[10px] text-[#8b261d]">
                    {ev.date}
                  </span>
                  <span className="text-[9px] uppercase tracking-wider px-1 bg-[#e6d6b0] text-[#574430]">
                    {ev.kind} · {ev.transferCount}r
                  </span>
                </div>
                <div className="font-semibold text-[#23170e] leading-snug mt-0.5 flex items-center justify-between gap-1">
                  <span className="truncate">{ev.title}</span>
                  {ev.wikipediaUrl && (
                    <a
                      href={ev.wikipediaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-[#1f4b66] shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Panel: Region Painting & Transfer Authoring */}
      <div
        id="editor-paint-panel"
        className="pointer-events-auto fixed top-16 right-3 bottom-3 z-20 w-76 atlas-paper p-3 flex flex-col overflow-y-auto"
      >
        <div className="flex items-center justify-between border-b border-[#856b49]/50 pb-2 mb-2.5">
          <div className="flex items-center gap-1.5">
            <Paintbrush className="w-4 h-4 text-[#8b261d]" />
            <h2 className="font-serif-atlas text-base font-bold text-[#23170e]">
              Region Painter
            </h2>
          </div>
          <span
            id="editor-selected-count"
            className="font-mono text-xs font-bold bg-[#8b261d] text-[#f9f3e5] px-2 py-0.5"
          >
            {selectedRegionIds.size} selected
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 mb-3 text-xs">
          <label className="flex items-center gap-1.5 cursor-pointer text-[#23170e]">
            <input
              id="editor-paint-whole-country-checkbox"
              type="checkbox"
              checked={paintByCountry}
              onChange={(e) => setPaintByCountry(e.target.checked)}
            />
            <span>Click selects whole country</span>
          </label>
          <button
            id="editor-clear-selection-button"
            type="button"
            disabled={selectedRegionIds.size === 0}
            onClick={() => setSelectedRegionIds(new Set())}
            className="atlas-btn px-2 py-0.5 text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear</span>
          </button>
        </div>

        {statusMsg && (
          <div
            id="editor-status-banner"
            className="mb-2.5 bg-[#2e5938]/12 border border-[#2e5938] px-2.5 py-1.5 text-[11px] text-[#1e4626] font-semibold flex items-start gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{statusMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div
            id="editor-error-banner"
            className="mb-2.5 bg-[#8b261d]/12 border border-[#8b261d] px-2.5 py-1.5 text-[11px] text-[#8b261d] font-semibold"
          >
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSaveNewEvent} className="space-y-2 text-xs">
          <div>
            <label className="block text-[10px] uppercase font-bold text-[#574430] mb-0.5">
              Transfer Selected Regions To Polity
            </label>
            <select
              id="editor-target-polity-select"
              value={formPolityId}
              onChange={(e) => setFormPolityId(e.target.value)}
              className="w-full bg-[#faf5e8] border border-[#6e5638] px-2 py-1.5 text-xs text-[#23170e]"
            >
              <option value="">(Stateless / Unclaimed Land)</option>
              {polities.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.qid})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] uppercase font-bold text-[#574430] mb-0.5">
                Event Date
              </label>
              <input
                id="editor-form-date-input"
                type="date"
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="w-full bg-[#faf5e8] border border-[#6e5638] px-2 py-1 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase font-bold text-[#574430] mb-0.5">
                Kind
              </label>
              <select
                id="editor-form-kind-select"
                value={formKind}
                onChange={(e) => setFormKind(e.target.value)}
                className="w-full bg-[#faf5e8] border border-[#6e5638] px-1.5 py-1 text-xs"
              >
                {EVENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[10px] uppercase font-bold text-[#574430] mb-0.5">
              Historical Event Title
            </label>
            <input
              id="editor-form-title-input"
              type="text"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="e.g. Treaty of Trianon"
              className="w-full bg-[#faf5e8] border border-[#6e5638] px-2 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="block text-[10px] uppercase font-bold text-[#574430] mb-0.5">
              Wikipedia Source URL
            </label>
            <input
              id="editor-form-wiki-input"
              type="url"
              value={formWikiUrl}
              onChange={(e) => setFormWikiUrl(e.target.value)}
              placeholder="https://en.wikipedia.org/wiki/..."
              className="w-full bg-[#faf5e8] border border-[#6e5638] px-2 py-1.5 text-xs"
            />
          </div>

          <button
            id="editor-create-event-button"
            type="submit"
            disabled={busy || selectedRegionIds.size === 0 || !formTitle.trim()}
            className="w-full atlas-btn-primary py-2 text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-45"
          >
            Create Event & Apply ({selectedRegionIds.size} Regions)
          </button>

          {activeEventId !== null && (
            <button
              id="editor-update-event-button"
              type="button"
              disabled={busy || selectedRegionIds.size === 0}
              onClick={handleApplyToExistingEvent}
              className="w-full atlas-btn py-1.5 text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              Add/Update Transfers on Event #{activeEventId}
            </button>
          )}
        </form>

        {/* Selected Regions Preview List */}
        <div className="mt-4 pt-3 border-t border-[#856b49]/50">
          <div className="text-[10px] uppercase tracking-wider font-bold text-[#574430] mb-1.5">
            Selected Atomic Regions ({jdnToIso(currentJdn)})
          </div>
          {selectedRegionIds.size === 0 ? (
            <p className="text-[11px] italic text-[#7a644b]">
              Click any province/region directly on the 3D globe to select it
              for transfer.
            </p>
          ) : (
            <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
              {Array.from(selectedRegionIds)
                .slice(0, 60)
                .map((rid) => {
                  const reg = loaded.world.regions[rid];
                  const ownerId = loaded.world.getRegionOwnerAt(rid, currentJdn);
                  const ownerName =
                    ownerId > 0
                      ? loaded.world.polities[ownerId]?.name || `#${ownerId}`
                      : "Unclaimed";
                  return (
                    <div
                      key={rid}
                      className="flex items-center justify-between gap-1 bg-[#faf5e8] border border-[#856b49]/50 px-2 py-1 text-[11px]"
                    >
                      <span className="truncate font-semibold text-[#23170e]">
                        {reg?.name || `Region #${rid}`}
                      </span>
                      <span className="text-[10px] text-[#574430] shrink-0">
                        {ownerName}
                      </span>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
