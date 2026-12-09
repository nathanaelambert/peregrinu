#!/usr/bin/env python3
"""
Lightweight stdlib-only SQLite CLI bridge for the local /editor Next.js API route.
Reads JSON command from stdin and prints JSON result to stdout.
Works on any Node version without native SQLite bindings.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "peregrinu.db"


def iso_to_jdn(iso: str) -> int:
    parts = iso.strip().split("-")
    y, m, d = int(parts[0]), int(parts[1]), int(parts[2])
    a = (14 - m) // 12
    yy = y + 4800 - a
    mm = m + 12 * a - 3
    return d + (153 * mm + 2) // 5 + 365 * yy + yy // 4 - yy // 100 + yy // 400 - 32045


def evaluate_assertions(conn: sqlite3.Connection) -> dict:
    cur = conn.cursor()
    rows = cur.execute(
        """SELECT a.id, a.city_name, a.city_id, a.check_date, a.check_jdn,
                  a.expected_polity_qid, a.note, c.region_id
           FROM fact_assertions a
           LEFT JOIN cities c ON c.id = a.city_id
           ORDER BY a.check_jdn, a.id"""
    ).fetchall()

    polities = {
        r[0]: (r[1], r[2])
        for r in cur.execute("SELECT id, wikidata_qid, name FROM polities").fetchall()
    }

    failed = []
    for aid, city_name, _city_id, check_date, check_jdn, expected_qid, note, rid in rows:
        actual_qid = None
        actual_name = None
        if rid is not None:
            own = cur.execute(
                """SELECT t.to_polity_id
                   FROM event_region_transfers t
                   JOIN historical_events e ON e.id = t.event_id
                   WHERE t.region_id = ? AND e.jdn <= ?
                   ORDER BY e.jdn DESC, e.id DESC
                   LIMIT 1""",
                (rid, check_jdn),
            ).fetchone()
            if own and own[0] is not None and own[0] in polities:
                actual_qid, actual_name = polities[own[0]]

        if actual_qid != expected_qid:
            failed.append(
                {
                    "id": aid,
                    "cityName": city_name,
                    "checkDate": check_date,
                    "expectedQid": expected_qid,
                    "actualQid": actual_qid,
                    "actualName": actual_name,
                    "note": note,
                }
            )

    return {
        "total": len(rows),
        "passed": len(rows) - len(failed),
        "failed": failed,
    }


def main() -> None:
    payload = json.loads(sys.stdin.read() or "{}")
    action = str(payload.get("action") or "get_all")

    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")

    try:
        if action == "get_all":
            polities = [
                dict(r)
                for r in conn.execute(
                    """SELECT p.id, p.wikidata_qid AS qid, p.name, cg.color_hex AS color,
                              p.wikipedia_url AS wikipediaUrl, p.confidence
                       FROM polities p
                       JOIN color_groups cg ON cg.id = p.color_group_id
                       ORDER BY p.name ASC"""
                ).fetchall()
            ]
            events = [
                dict(r)
                for r in conn.execute(
                    """SELECT e.id, e.event_date AS date, e.jdn, e.kind, e.title, e.summary,
                              e.wikipedia_url AS wikipediaUrl, e.confidence,
                              COUNT(t.region_id) AS transferCount
                       FROM historical_events e
                       LEFT JOIN event_region_transfers t ON t.event_id = e.id
                       GROUP BY e.id
                       ORDER BY e.jdn ASC, e.id ASC"""
                ).fetchall()
            ]
            stats = dict(
                conn.execute(
                    """SELECT
                         (SELECT COUNT(*) FROM regions) AS regionCount,
                         (SELECT COUNT(*) FROM region_arcs) AS arcCount,
                         (SELECT COUNT(*) FROM polities) AS polityCount,
                         (SELECT COUNT(*) FROM historical_events) AS eventCount,
                         (SELECT COUNT(*) FROM cities) AS cityCount,
                         (SELECT COUNT(*) FROM canals) AS canalCount"""
                ).fetchone()
            )
            assertions = evaluate_assertions(conn)
            print(
                json.dumps(
                    {
                        "stats": stats,
                        "polities": polities,
                        "events": events,
                        "assertions": assertions,
                    }
                )
            )
            return

        if action == "run_assertions":
            print(json.dumps({"ok": True, "assertions": evaluate_assertions(conn)}))
            return

        if action == "get_event_transfers":
            eid = int(payload["eventId"])
            rows = [
                dict(r)
                for r in conn.execute(
                    """SELECT region_id AS regionId, to_polity_id AS toPolityId
                       FROM event_region_transfers
                       WHERE event_id = ?""",
                    (eid,),
                ).fetchall()
            ]
            print(json.dumps({"ok": True, "transfers": rows}))
            return

        if action == "create_event":
            event_date = str(payload.get("date") or "").strip()
            title = str(payload.get("title") or "").strip()
            kind = str(payload.get("kind") or "border_adjustment").strip()
            summary = str(payload.get("summary") or "").strip() or title
            wiki_url = str(payload.get("wikipediaUrl") or "").strip() or None
            raw_pid = payload.get("toPolityId")
            to_pid = int(raw_pid) if raw_pid not in (None, "", 0, "0") else None
            rids = [int(x) for x in payload.get("regionIds") or [] if int(x) >= 0]

            if not event_date or len(event_date) != 10 or not title or not rids:
                raise ValueError("Invalid event date, title, or region selection")

            jdn = iso_to_jdn(event_date)
            cur = conn.cursor()
            cur.execute(
                """INSERT INTO historical_events
                   (event_date, jdn, date_precision, kind, title, summary, wikipedia_url, confidence)
                   VALUES (?, ?, 'day', ?, ?, ?, ?, 'verified')""",
                (event_date, jdn, kind, title, summary, wiki_url),
            )
            event_id = cur.lastrowid
            cur.executemany(
                """INSERT OR REPLACE INTO event_region_transfers (event_id, region_id, to_polity_id)
                   VALUES (?, ?, ?)""",
                [(event_id, rid, to_pid) for rid in rids],
            )
            conn.commit()
            print(
                json.dumps(
                    {
                        "ok": True,
                        "eventId": event_id,
                        "transferCount": len(rids),
                        "assertions": evaluate_assertions(conn),
                    }
                )
            )
            return

        if action == "update_event_transfers":
            eid = int(payload["eventId"])
            raw_pid = payload.get("toPolityId")
            to_pid = int(raw_pid) if raw_pid not in (None, "", 0, "0") else None
            rids = [int(x) for x in payload.get("regionIds") or [] if int(x) >= 0]
            if eid <= 0 or not rids:
                raise ValueError("Invalid eventId or regionIds")
            conn.executemany(
                """INSERT OR REPLACE INTO event_region_transfers (event_id, region_id, to_polity_id)
                   VALUES (?, ?, ?)""",
                [(eid, rid, to_pid) for rid in rids],
            )
            conn.commit()
            print(
                json.dumps(
                    {
                        "ok": True,
                        "eventId": eid,
                        "transferCount": len(rids),
                        "assertions": evaluate_assertions(conn),
                    }
                )
            )
            return

        if action == "delete_event":
            eid = int(payload["eventId"])
            conn.execute(
                "DELETE FROM historical_events WHERE id = ? AND kind != 'baseline'",
                (eid,),
            )
            conn.commit()
            print(json.dumps({"ok": True, "assertions": evaluate_assertions(conn)}))
            return

        raise ValueError(f"Unknown action: {action}")
    finally:
        conn.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)
