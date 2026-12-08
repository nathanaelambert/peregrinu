#!/usr/bin/env python3
"""
Fetches real historical summaries and canonical Wikipedia links from the Wikipedia REST API
for:
  1. Major wars, invasions, military occupations, revolutions, and treaties (1886-2019)
     that redefined effective de facto borders.
  2. Sovereign countries, empires, protectorates, and historical states.
Caches results to data/raw/wiki_cache.json.
"""

import concurrent.futures
import json
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
RAW.mkdir(parents=True, exist_ok=True)
CACHE_PATH = RAW / "wiki_cache.json"

# Comprehensive list of wars, invasions, occupations, and treaties redefining effective borders (1886-2019)
HISTORICAL_WARS_AND_TREATIES = [
    # 1886 - 1913
    (1889, 1, "Treaty of Wuchale", ["325", "530"]),
    (1895, 1, "Treaty of Shimonoseki", ["740", "710"]),
    (1896, 0, "Battle of Adwa", ["530", "325"]),
    (1898, 2, "Spanish–American War", ["2", "230"]),
    (1898, 3, "Treaty of Paris (1898)", ["2", "230"]),
    (1899, 0, "Anglo-Egyptian Condominium", ["200", "651"]),
    (1900, 2, "Second Boer War", ["200", "560"]),
    (1903, 3, "Separation of Panama from Colombia", ["2", "95", "100"]),
    (1905, 3, "Treaty of Portsmouth", ["740", "365"]),
    (1908, 3, "Bosnian Crisis", ["300", "640"]),
    (1910, 2, "Japan–Korea Treaty of 1910", ["740", "730"]),
    (1911, 3, "Italo-Turkish War", ["325", "640"]),
    (1912, 0, "Xinhai Revolution", ["710"]),
    (1912, 1, "Treaty of Fes", ["220", "230", "600"]),
    (1912, 3, "First Balkan War", ["640", "350", "345", "355"]),
    (1913, 2, "Second Balkan War", ["355", "350", "345", "360", "640"]),
    # WWI & Aftermath (1914 - 1923)
    (1914, 2, "German invasion of Belgium (1914)", ["255", "211"]),
    (1914, 2, "Panama Canal", ["2", "95"]),
    (1915, 2, "Great Retreat (Russian)", ["255", "300", "365"]),
    (1915, 3, "Serbian campaign (1915)", ["300", "255", "355", "345"]),
    (1916, 2, "Arab Revolt", ["640", "200"]),
    (1917, 1, "Fall of Baghdad (1917)", ["200", "640"]),
    (1917, 3, "October Revolution", ["365"]),
    (1917, 3, "Battle of Jerusalem", ["200", "640"]),
    (1918, 1, "Treaty of Brest-Litovsk", ["255", "300", "365", "369"]),
    (1918, 3, "Armistice of 11 November 1918", ["220", "200", "255"]),
    (1918, 3, "Dissolution of Austria-Hungary", ["300", "305", "310", "315", "345"]),
    (1919, 2, "Occupation of Smyrna", ["350", "640"]),
    (1919, 2, "Treaty of Versailles", ["220", "255", "290", "200", "211", "390"]),
    (1919, 3, "Treaty of Saint-Germain-en-Laye (1919)", ["305", "325", "315", "345"]),
    (1920, 2, "Treaty of Trianon", ["310", "360", "315", "345"]),
    (1920, 2, "Polish–Soviet War", ["290", "365"]),
    (1921, 1, "Peace of Riga", ["290", "365"]),
    (1921, 3, "Anglo-Irish Treaty", ["200", "205"]),
    (1922, 3, "Turkish War of Independence", ["640", "350"]),
    (1922, 3, "Creation of the Soviet Union", ["365"]),
    (1923, 2, "Treaty of Lausanne", ["640", "350", "200", "220"]),
    # Interwar & WWII Invasions & Effective Occupations (1931 - 1945)
    (1931, 3, "Japanese invasion of Manchuria", ["740", "710"]),
    (1935, 3, "Second Italo-Ethiopian War", ["325", "530"]),
    (1937, 2, "Second Sino-Japanese War", ["740", "710"]),
    (1938, 1, "Anschluss", ["255", "305"]),
    (1938, 3, "Munich Agreement", ["255", "315"]),
    (1938, 3, "First Vienna Award", ["310", "315"]),
    (1939, 1, "German occupation of Czechoslovakia", ["255", "315"]),
    (1939, 1, "Italian invasion of Albania", ["325", "339"]),
    (1939, 3, "Invasion of Poland", ["255", "365", "290"]),
    (1939, 3, "Winter War", ["365", "375"]),
    (1940, 1, "Operation Weserübung", ["255", "390", "385"]),
    (1940, 2, "Battle of France", ["255", "220", "210", "211", "212"]),
    (1940, 2, "German military administration in occupied France during World War II", ["255", "220"]),
    (1940, 2, "Soviet occupation of the Baltic states (1940)", ["365", "366", "367", "368"]),
    (1940, 2, "Soviet occupation of Bessarabia and Northern Bukovina", ["365", "360"]),
    (1940, 3, "Second Vienna Award", ["310", "360"]),
    (1941, 1, "Invasion of Yugoslavia", ["255", "325", "310", "355", "345"]),
    (1941, 1, "Axis occupation of Greece", ["255", "325", "355", "350"]),
    (1941, 1, "East African campaign (World War II)", ["200", "325", "530"]),
    (1941, 2, "Operation Barbarossa", ["255", "365"]),
    (1941, 3, "Japanese occupation of Hong Kong", ["740", "200", "710"]),
    (1942, 0, "Japanese occupation of the Philippines", ["740", "2", "840"]),
    (1942, 0, "Fall of Singapore", ["740", "200", "820"]),
    (1942, 1, "Japanese occupation of the Dutch East Indies", ["740", "210", "850"]),
    (1942, 1, "Japanese occupation of Burma", ["740", "200", "775"]),
    (1942, 3, "Operation Torch", ["2", "200", "220"]),
    (1942, 3, "Case Anton", ["255", "325", "220"]),
    (1943, 2, "Allied invasion of Italy", ["2", "200", "325", "255"]),
    (1944, 2, "Liberation of Paris", ["220", "2", "200", "255"]),
    (1944, 2, "Operation Bagration", ["365", "255", "290"]),
    (1945, 1, "German Instrument of Surrender", ["255", "2", "200", "220", "365", "290"]),
    (1945, 2, "Potsdam Agreement", ["255", "290", "365", "2", "200"]),
    (1945, 2, "Surrender of Japan", ["740", "2", "710", "365", "732", "731"]),
    # Cold War, Decolonization & Wars (1946 - 2019)
    (1946, 2, "Treaty of Manila (1946)", ["2", "840"]),
    (1947, 2, "Partition of India", ["200", "750", "770"]),
    (1948, 1, "1948 Arab–Israeli War", ["666", "651", "663"]),
    (1949, 3, "Proclamation of the People's Republic of China", ["710", "713"]),
    (1949, 3, "Dutch–Indonesian Round Table Conference", ["210", "850"]),
    (1950, 2, "Korean War", ["731", "732", "2", "710"]),
    (1954, 2, "1954 Geneva Conference", ["220", "816", "817"]),
    (1956, 1, "Franco-Moroccan Joint Declaration", ["220", "230", "600"]),
    (1956, 3, "Suez Crisis", ["651", "200", "220", "666"]),
    (1960, 2, "Year of Africa", ["220", "200", "211"]),
    (1961, 3, "Annexation of Goa", ["750", "235"]),
    (1962, 2, "Évian Accords", ["220", "615"]),
    (1963, 3, "Malaysia Agreement", ["200", "820", "830"]),
    (1965, 2, "Independence of Singapore Agreement 1965", ["830", "820"]),
    (1967, 2, "Six-Day War", ["666", "651", "663", "652"]),
    (1971, 3, "Bangladesh Liberation War", ["771", "770", "750"]),
    (1974, 2, "Turkish invasion of Cyprus", ["640", "352"]),
    (1975, 1, "Fall of Saigon", ["816", "817"]),
    (1975, 2, "Alvor Agreement", ["235", "540", "541"]),
    (1975, 3, "Indonesian invasion of East Timor", ["850", "860"]),
    (1979, 1, "Egypt–Israel peace treaty", ["651", "666"]),
    (1982, 1, "Falklands War", ["200", "160"]),
    (1990, 2, "Iraqi invasion of Kuwait", ["645", "690"]),
    (1990, 3, "German reunification", ["255", "260", "265"]),
    (1990, 1, "Yemeni unification", ["678", "680"]),
    (1991, 0, "Gulf War", ["690", "645", "2"]),
    (1991, 2, "Breakup of Yugoslavia", ["345", "344", "349", "346"]),
    (1991, 3, "Dissolution of the Soviet Union", ["365", "369", "370", "372", "705"]),
    (1993, 0, "Dissolution of Czechoslovakia", ["315", "316", "317"]),
    (1993, 1, "Eritrean–Ethiopian War", ["531", "530"]),
    (1997, 2, "Handover of Hong Kong", ["710", "200"]),
    (1999, 3, "Transfer of sovereignty over Macau", ["710", "235"]),
    (2002, 1, "2002 East Timorese independence", ["860", "850"]),
    (2006, 2, "2006 Montenegrin independence referendum", ["341", "345"]),
    (2008, 0, "2008 Kosovo declaration of independence", ["347", "345"]),
    (2011, 2, "2011 South Sudanese independence referendum", ["626", "625"]),
    (2014, 1, "Annexation of Crimea by the Russian Federation", ["365", "369"]),
]


def fetch_wiki_summary(title: str) -> dict:
    encoded = urllib.parse.quote(title.replace(" ", "_"), safe="")
    url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{encoded}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "PeregrinuHistoricalAtlas/1.0 (https://github.com/peregrinu; educational historical map game)"
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            extract = data.get("extract") or ""
            # Trim to clean 2-3 sentence overview (~340 chars)
            if len(extract) > 360:
                cut = extract[:360].rfind(". ")
                extract = (extract[: cut + 1] if cut > 120 else extract[:357] + "...")
            page_url = (
                data.get("content_urls", {}).get("desktop", {}).get("page")
                or f"https://en.wikipedia.org/wiki/{encoded}"
            )
            return {
                "title": data.get("title") or title,
                "extract": extract,
                "url": page_url,
            }
    except Exception:
        return {
            "title": title,
            "extract": f"Historical record concerning {title}.",
            "url": f"https://en.wikipedia.org/wiki/{encoded}",
        }


def main():
    existing = {}
    if CACHE_PATH.exists():
        try:
            existing = json.loads(CACHE_PATH.read_text())
        except Exception:
            existing = {}

    events_cache = existing.get("events", {})
    countries_cache = existing.get("countries", {})

    # Collect unique country names from CShapes
    import lzma
    tj_path = RAW / "cshapes" / "inst" / "extdata" / "cshapes_2_gw.topojson.xz"
    with lzma.open(tj_path) as f:
        tj = json.load(f)
    raw_geoms = tj["objects"]["cshapes_2_gw"]["geometries"]

    country_queries = {}
    # Map known CShapes names to clean Wikipedia article titles
    WIKI_COUNTRY_OVERRIDES = {
        "United Kingdom": "British Empire",
        "France": "French colonial empire",
        "Germany (Prussia)": "German Reich",
        "Russia (Soviet Union)": "Soviet Union",
        "Turkey (Ottoman Empire)": "Ottoman Empire",
        "Austria-Hungary": "Austria-Hungary",
        "Italy/Sardinia": "Kingdom of Italy",
        "Spain": "Spanish Empire",
        "Portugal": "Portuguese Empire",
        "Netherlands": "Dutch Empire",
        "Belgium": "Belgian colonial empire",
        "Japan": "Empire of Japan",
        "United States of America": "United States",
        "China": "China",
        "Korea, Republic of": "South Korea",
        "Korea, People's Republic of": "North Korea",
        "German Federal Republic": "West Germany",
        "German Democratic Republic": "East Germany",
        "Congo, Democratic Republic of (Zaire)": "Democratic Republic of the Congo",
        "Yugoslavia": "Yugoslavia",
        "Czechoslovakia": "Czechoslovakia",
        "Rumania": "Romania",
        "Iran (Persia)": "Iran",
        "Myanmar (Burma)": "Myanmar",
        "Sri Lanka (Ceylon)": "Sri Lanka",
        "Zimbabwe (Rhodesia)": "Zimbabwe",
        "Tanzania/Tanganyika": "Tanzania",
        "Vietnam, Democratic Republic of": "Vietnam",
        "Vietnam, Republic of": "South Vietnam",
        "Yemen (Arab Republic of Yemen)": "Yemen",
        "Yemen, People's Republic of": "South Yemen",
    }

    for g in raw_geoms:
        p = g["properties"]
        owner = str(p["owner"])
        gw = str(p["gwcode"])
        cname = p["country_name"]
        kid = f"INT_{gw}" if owner in ("0", "1") else owner
        if kid not in country_queries and (p["status"] == "independent" or owner in ("0", "1")):
            clean_q = WIKI_COUNTRY_OVERRIDES.get(cname, cname.split(" (")[0])
            country_queries[kid] = clean_q

    # Add remaining owners if not yet in country_queries
    for g in raw_geoms:
        p = g["properties"]
        owner = str(p["owner"])
        if owner not in ("0", "1") and owner not in country_queries:
            cname = p["country_name"]
            country_queries[owner] = WIKI_COUNTRY_OVERRIDES.get(cname, cname.split(" (")[0])

    # Also add Vichy France
    country_queries["220_VICHY"] = "Vichy France"

    to_fetch_events = [
        ev[2] for ev in HISTORICAL_WARS_AND_TREATIES if ev[2] not in events_cache
    ]
    to_fetch_countries = [
        (kid, q) for kid, q in country_queries.items() if kid not in countries_cache
    ]

    print(
        f"Fetching {len(to_fetch_events)} Wikipedia war/treaty pages and {len(to_fetch_countries)} country pages..."
    )

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        ev_futs = {pool.submit(fetch_wiki_summary, title): title for title in to_fetch_events}
        for fut in concurrent.futures.as_completed(ev_futs):
            t = ev_futs[fut]
            events_cache[t] = fut.result()

        c_futs = {pool.submit(fetch_wiki_summary, q): kid for kid, q in to_fetch_countries}
        for fut in concurrent.futures.as_completed(c_futs):
            kid = c_futs[fut]
            countries_cache[kid] = fut.result()

    out = {
        "events_spec": [
            {"year": y, "season": s, "wikiKey": title, "countries": c_list}
            for (y, s, title, c_list) in HISTORICAL_WARS_AND_TREATIES
        ],
        "events": events_cache,
        "countries": countries_cache,
    }
    CACHE_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2))
    print(
        f"Saved {len(events_cache)} events and {len(countries_cache)} countries to {CACHE_PATH}!"
    )


if __name__ == "__main__":
    main()
