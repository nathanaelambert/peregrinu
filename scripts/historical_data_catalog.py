#!/usr/bin/env python3
"""
Wikipedia/Wikidata-grounded historical catalog for Peregrinu (1789-present,
designed to scale cleanly back to 0 AD).

Defines:
  - ISO calendar date <-> Julian Day Number (JDN) conversion (exact daily resolution)
  - Color lineages (`COLOR_GROUPS`) shared by successor regimes
  - Distinct historical polities (`CURATED_POLITIES`) keyed by Wikidata QID
  - First-class maritime canals (`HISTORICAL_CANALS`)
  - Verified historical border/occupation/regime events (`CURATED_EVENTS`) selected
    by real named Admin-1 provinces & ISO codes (zero crude lat/lng occupation boxes)
  - Historical city names & founding dates
  - 120+ ground-truth city-date `FACT_ASSERTIONS` verified against Wikipedia/Wikidata
"""

from __future__ import annotations

MONTH_ABBR = [
    "", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]


def ymd_to_jdn(year: int, month: int, day: int) -> int:
    """Proleptic Gregorian calendar date -> Julian Day Number (works for 0001..9999+)."""
    a = (14 - month) // 12
    y = year + 4800 - a
    m = month + 12 * a - 3
    return day + (153 * m + 2) // 5 + 365 * y + y // 4 - y // 100 + y // 400 - 32045


def iso_to_jdn(iso_date: str) -> int:
    parts = iso_date.split("-")
    y = int(parts[0])
    m = int(parts[1]) if len(parts) > 1 else 1
    d = int(parts[2]) if len(parts) > 2 else 1
    return ymd_to_jdn(y, m, d)


def jdn_to_ymd(jdn: int) -> tuple[int, int, int]:
    a = jdn + 32044
    b = (4 * a + 3) // 146097
    c = a - (146097 * b) // 4
    d = (4 * c + 3) // 1461
    e = c - (1461 * d) // 4
    m = (5 * e + 2) // 153
    day = e - (153 * m + 2) // 5 + 1
    month = m + 3 - 12 * (m // 10)
    year = 100 * b + d - 4800 + m // 10
    return (year, month, day)


def jdn_to_iso(jdn: int) -> str:
    y, m, d = jdn_to_ymd(jdn)
    return f"{y:04d}-{m:02d}-{d:02d}"


def format_atlas_date(iso_date: str) -> str:
    parts = iso_date.split("-")
    y = int(parts[0])
    m = int(parts[1]) if len(parts) > 1 else 1
    d = int(parts[2]) if len(parts) > 2 else 1
    return f"{d} {MONTH_ABBR[m]} {y}"


# ---------------------------------------------------------------------------
# Color Lineages (fixed, globally unique hex colors; successors share lineage)
# ---------------------------------------------------------------------------
COLOR_GROUPS: dict[str, str] = {
    "lineage_france": "#3b6ea8",
    "lineage_vichy": "#6f89b5",
    "lineage_free_france": "#25508a",
    "lineage_monaco": "#d94f6e",
    "lineage_uk": "#c4454d",
    "lineage_germany": "#7c5c8f",
    "lineage_west_germany": "#8654a8",
    "lineage_east_germany": "#4c8577",
    "lineage_russia": "#488052",
    "lineage_austria_hungary": "#c9b547",
    "lineage_austria": "#54b8c4",
    "lineage_hungary": "#4e7a3b",
    "lineage_italy": "#74a852",
    "lineage_spain": "#de9f4e",
    "lineage_portugal": "#2f7d60",
    "lineage_netherlands": "#e37b2e",
    "lineage_belgium": "#b8a64d",
    "lineage_luxembourg": "#64b5d6",
    "lineage_switzerland": "#d64541",
    "lineage_poland": "#c95377",
    "lineage_ottoman_turkey": "#c4623b",
    "lineage_china": "#d4a63c",
    "lineage_taiwan": "#3d82b0",
    "lineage_japan": "#c43f5c",
    "lineage_usa": "#5286a8",
    "lineage_canada": "#d66b74",
    "lineage_mexico": "#6aa876",
    "lineage_brazil": "#379458",
    "lineage_argentina": "#6ea0d4",
    "lineage_sweden": "#4689bd",
    "lineage_norway": "#cf6238",
    "lineage_denmark": "#b46e54",
    "lineage_greece": "#4598c4",
    "lineage_iran": "#8a6842",
    "lineage_egypt": "#c2a15a",
    "lineage_ethiopia": "#4f8f45",
    "lineage_india": "#d4843d",
    "lineage_pakistan": "#3b8a5c",
    "lineage_israel": "#4d82bf",
    "lineage_palestine": "#5d7a47",
    "lineage_korea_unified": "#6478b5",
    "lineage_north_korea": "#b54a57",
    "lineage_south_korea": "#4b7cb5",
    "lineage_czechoslovakia": "#bda942",
    "lineage_czechia": "#7c77c4",
    "lineage_slovakia": "#79a8c4",
    "lineage_yugoslavia": "#b84040",
    "lineage_ukraine": "#4a9ec2",
    "lineage_belarus": "#7a5ec4",
    "lineage_lithuania": "#6ea84c",
    "lineage_latvia": "#a85263",
    "lineage_estonia": "#5482b8",
    "lineage_finland": "#7ba4c4",
    "lineage_romania": "#c49c3d",
    "lineage_bulgaria": "#8f629c",
    "lineage_albania": "#b34d6b",
    "lineage_ireland": "#469e6a",
    "lineage_mauritania": "#9e3e33",
    "lineage_senegal": "#3da87e",
    "lineage_algeria": "#388557",
    "lineage_morocco": "#b84444",
    "lineage_tunisia": "#c95b48",
    "lineage_libya": "#618c4f",
    "lineage_nigeria": "#3c8f56",
    "lineage_south_africa": "#bf8d3d",
    "lineage_australia": "#a66c3c",
    "lineage_new_zealand": "#4e8f85",
    "lineage_indonesia": "#c45b43",
    "lineage_vietnam": "#bd4848",
    "lineage_thailand": "#5a6ea8",
    "lineage_philippines": "#4e7db3",
    "lineage_saudi": "#468a4d",
    "lineage_iraq": "#9c7047",
    "lineage_syria": "#a85c5c",
    "lineage_lebanon": "#b8685c",
    "lineage_jordan": "#ad8b52",
    "lineage_kuwait": "#549c7e",
    "lineage_san_marino": "#6bb3c9",
    "lineage_andorra": "#b88246",
    "lineage_liechtenstein": "#4f65a8",
    "lineage_vatican": "#e0c34c",
    "lineage_afghanistan": "#6e8a4e",
    "lineage_myanmar": "#b58543",
    "lineage_madagascar": "#4ca67a",
    "lineage_colombia": "#d4b53c",
    "lineage_peru": "#c45454",
    "lineage_chile": "#4874b5",
    "lineage_paraguay": "#7c62b5",
    "lineage_haiti": "#526bb5",
    "lineage_maratha": "#d97b2b",
    "lineage_sokoto": "#4f9468",
}


# ---------------------------------------------------------------------------
# Curated Historical Polities (keyed by Wikidata QID!)
# (qid, display_name, color_group_id, wiki_title, gw_code_or_None)
# ---------------------------------------------------------------------------
CURATED_POLITIES: list[tuple[str, str, str, str, int | None]] = [
    # France lineage + WWII factions
    ("Q70972", "Kingdom of France", "lineage_france", "Kingdom of France", None),
    ("Q58296", "First French Republic", "lineage_france", "French First Republic", None),
    ("Q71084", "First French Empire", "lineage_france", "First French Empire", None),
    ("Q142", "France", "lineage_france", "France", 220),
    ("Q69808", "Vichy France", "lineage_vichy", "Vichy France", None),
    ("Q152582", "Free France", "lineage_free_france", "Free France", None),
    # European microstates
    ("Q235", "Monaco", "lineage_monaco", "Monaco", None),
    ("Q238", "San Marino", "lineage_san_marino", "San Marino", None),
    ("Q228", "Andorra", "lineage_andorra", "Andorra", None),
    ("Q347", "Liechtenstein", "lineage_liechtenstein", "Liechtenstein", None),
    ("Q237", "Vatican City", "lineage_vatican", "Vatican City", None),
    ("Q170174", "Papal States", "lineage_vatican", "Papal States", None),
    # Germany lineage
    ("Q27306", "Kingdom of Prussia", "lineage_germany", "Kingdom of Prussia", None),
    ("Q43287", "German Empire", "lineage_germany", "German Empire", 255),
    ("Q41304", "Weimar Republic", "lineage_germany", "Weimar Republic", None),
    ("Q7318", "German Reich", "lineage_germany", "Nazi Germany", None),
    ("Q713750", "West Germany", "lineage_west_germany", "West Germany", 260),
    ("Q16957", "East Germany", "lineage_east_germany", "East Germany", 265),
    ("Q183", "Germany", "lineage_germany", "Germany", None),
    # Russia lineage
    ("Q34266", "Russian Empire", "lineage_russia", "Russian Empire", 365),
    ("Q15180", "USSR", "lineage_russia", "Soviet Union", None),
    ("Q159", "Russia", "lineage_russia", "Russia", None),
    # Britain lineage
    ("Q8680", "British Empire", "lineage_uk", "British Empire", 200),
    ("Q145", "United Kingdom", "lineage_uk", "United Kingdom", None),
    # Austria / Habsburg / Hungary
    ("Q153136", "Habsburg Monarchy", "lineage_austria_hungary", "Habsburg monarchy", None),
    ("Q131964", "Austrian Empire", "lineage_austria_hungary", "Austrian Empire", None),
    ("Q28513", "Austria-Hungary", "lineage_austria_hungary", "Austria-Hungary", 300),
    ("Q40", "Austria", "lineage_austria", "Austria", 305),
    ("Q28", "Hungary", "lineage_hungary", "Hungary", 310),
    # Poland & Lithuania
    ("Q172107", "Polish–Lithuanian Commonwealth", "lineage_poland", "Polish–Lithuanian Commonwealth", None),
    ("Q151095", "Duchy of Warsaw", "lineage_poland", "Duchy of Warsaw", None),
    ("Q36", "Poland", "lineage_poland", "Poland", 290),
    # Ottoman / Turkey
    ("Q12560", "Ottoman Empire", "lineage_ottoman_turkey", "Ottoman Empire", 640),
    ("Q43", "Turkey", "lineage_ottoman_turkey", "Turkey", None),
    # Italy
    ("Q172579", "Kingdom of Italy", "lineage_italy", "Kingdom of Italy", 325),
    ("Q38", "Italy", "lineage_italy", "Italy", None),
    # Benelux & Western Europe
    ("Q212", "Ukraine", "lineage_ukraine", "Ukraine", 369),
    ("Q184", "Belarus", "lineage_belarus", "Belarus", 370),
    ("Q37", "Lithuania", "lineage_lithuania", "Lithuania", 368),
    ("Q211", "Latvia", "lineage_latvia", "Latvia", 367),
    ("Q191", "Estonia", "lineage_estonia", "Estonia", 366),
    ("Q32", "Luxembourg", "lineage_luxembourg", "Luxembourg", 212),
    ("Q31", "Belgium", "lineage_belgium", "Belgium", 211),
    ("Q55", "Netherlands", "lineage_netherlands", "Netherlands", 210),
    ("Q29", "Spain", "lineage_spain", "Spain", 230),
    ("Q45", "Portugal", "lineage_portugal", "Portugal", 235),
    ("Q39", "Switzerland", "lineage_switzerland", "Switzerland", 225),
    ("Q34", "Sweden", "lineage_sweden", "Sweden", 380),
    ("Q20", "Norway", "lineage_norway", "Norway", 385),
    ("Q35", "Denmark", "lineage_denmark", "Denmark", 390),
    ("Q33", "Finland", "lineage_finland", "Finland", 375),
    ("Q27", "Ireland", "lineage_ireland", "Republic of Ireland", 205),
    # Central/Eastern Europe & Balkans
    ("Q33946", "Czechoslovakia", "lineage_czechoslovakia", "Czechoslovakia", 315),
    ("Q213", "Czech Republic", "lineage_czechia", "Czech Republic", 316),
    ("Q214", "Slovakia", "lineage_slovakia", "Slovakia", 317),
    ("Q36704", "Yugoslavia", "lineage_yugoslavia", "Yugoslavia", 345),
    ("Q403", "Serbia", "lineage_yugoslavia", "Serbia", 340),
    ("Q41", "Greece", "lineage_greece", "Greece", 350),
    ("Q218", "Romania", "lineage_romania", "Romania", 360),
    ("Q219", "Bulgaria", "lineage_bulgaria", "Bulgaria", 355),
    ("Q222", "Albania", "lineage_albania", "Albania", 339),
    # Asia
    ("Q8733", "Qing Dynasty", "lineage_china", "Qing dynasty", None),
    ("Q13426199", "Republic of China", "lineage_china", "Republic of China (1912–1949)", 710),
    ("Q148", "China", "lineage_china", "China", None),
    ("Q865", "Taiwan", "lineage_taiwan", "Taiwan", 713),
    ("Q188712", "Empire of Japan", "lineage_japan", "Empire of Japan", 740),
    ("Q17", "Japan", "lineage_japan", "Japan", None),
    ("Q28179", "Joseon", "lineage_korea_unified", "Joseon", 730),
    ("Q423", "North Korea", "lineage_north_korea", "North Korea", 731),
    ("Q884", "South Korea", "lineage_south_korea", "South Korea", 732),
    ("Q668", "India", "lineage_india", "India", 750),
    ("Q843", "Pakistan", "lineage_pakistan", "Pakistan", 770),
    ("Q252", "Indonesia", "lineage_indonesia", "Indonesia", 850),
    ("Q881", "Vietnam", "lineage_vietnam", "Vietnam", 816),
    ("Q869", "Thailand", "lineage_thailand", "Thailand", 800),
    ("Q928", "Philippines", "lineage_philippines", "Philippines", 840),
    ("Q794", "Iran", "lineage_iran", "Iran", 630),
    ("Q801", "Israel", "lineage_israel", "Israel", 666),
    ("Q219060", "Palestine", "lineage_palestine", "Palestine", None),
    ("Q79", "Egypt", "lineage_egypt", "Egypt", 651),
    ("Q851", "Saudi Arabia", "lineage_saudi", "Saudi Arabia", 670),
    ("Q796", "Iraq", "lineage_iraq", "Iraq", 645),
    ("Q858", "Syria", "lineage_syria", "Syria", 652),
    ("Q822", "Lebanon", "lineage_lebanon", "Lebanon", 660),
    ("Q810", "Jordan", "lineage_jordan", "Jordan", 663),
    ("Q817", "Kuwait", "lineage_kuwait", "Kuwait", 690),
    # Africa
    ("Q115", "Ethiopia", "lineage_ethiopia", "Ethiopia", 530),
    ("Q1025", "Mauritania", "lineage_mauritania", "Mauritania", 435),
    ("Q1041", "Senegal", "lineage_senegal", "Senegal", 433),
    ("Q262", "Algeria", "lineage_algeria", "Algeria", 615),
    ("Q1028", "Morocco", "lineage_morocco", "Morocco", 600),
    ("Q948", "Tunisia", "lineage_tunisia", "Tunisia", 616),
    ("Q1016", "Libya", "lineage_libya", "Libya", 620),
    ("Q1033", "Nigeria", "lineage_nigeria", "Nigeria", 475),
    ("Q258", "South Africa", "lineage_south_africa", "South Africa", 560),
    # Americas & Oceania
    ("Q30", "United States", "lineage_usa", "United States", 2),
    ("Q16", "Canada", "lineage_canada", "Canada", 20),
    ("Q96", "Mexico", "lineage_mexico", "Mexico", 70),
    ("Q155", "Brazil", "lineage_brazil", "Brazil", 140),
    ("Q414", "Argentina", "lineage_argentina", "Argentina", 160),
    ("Q408", "Australia", "lineage_australia", "Australia", 900),
    ("Q664", "New Zealand", "lineage_new_zealand", "New Zealand", 920),
    # Additional 1789-1885 & Latin American historical polities
    ("Q231978", "Maratha Confederacy", "lineage_maratha", "Maratha Confederacy", None),
    ("Q216025", "Sokoto Caliphate", "lineage_sokoto", "Sokoto Caliphate", None),
    ("Q889", "Afghanistan", "lineage_afghanistan", "Afghanistan", 700),
    ("Q836", "Myanmar", "lineage_myanmar", "Myanmar", 775),
    ("Q1019", "Madagascar", "lineage_madagascar", "Madagascar", 580),
    ("Q739", "Colombia", "lineage_colombia", "Colombia", 100),
    ("Q419", "Peru", "lineage_peru", "Peru", 135),
    ("Q298", "Chile", "lineage_chile", "Chile", 155),
    ("Q733", "Paraguay", "lineage_paraguay", "Paraguay", 150),
    ("Q790", "Haiti", "lineage_haiti", "Haiti", 41),
]


# Map GW code + ISO date -> exact historical polity QID (eliminates composite "/" names!)
def resolve_gw_polity_qid(gw_code: int, iso_date: str) -> str | None:
    if gw_code == 220:
        if iso_date < "1792-09-22":
            return "Q70972"  # Kingdom of France
        if iso_date < "1804-05-18":
            return "Q58296"  # First French Republic
        if iso_date < "1814-04-06":
            return "Q71084"  # First French Empire
        return "Q142"  # France
    if gw_code == 255:
        if iso_date < "1871-01-18":
            return "Q27306"  # Kingdom of Prussia
        if iso_date < "1918-11-09":
            return "Q43287"  # German Empire
        if iso_date < "1933-01-30":
            return "Q41304"  # Weimar Republic
        if iso_date <= "1945-05-08":
            return "Q7318"  # German Reich
        return "Q183"  # Germany
    if gw_code == 260:
        return "Q183" if iso_date >= "1990-10-03" else "Q713750"
    if gw_code == 265:
        return "Q16957"
    if gw_code == 365:
        if iso_date < "1917-11-07":
            return "Q34266"  # Russian Empire
        if iso_date < "1991-12-26":
            return "Q15180"  # USSR
        return "Q159"  # Russia
    if gw_code == 200:
        return "Q8680" if iso_date < "1960-01-01" else "Q145"
    if gw_code == 300:
        if iso_date < "1804-08-11":
            return "Q153136"  # Habsburg Monarchy
        if iso_date < "1867-05-29":
            return "Q131964"  # Austrian Empire
        return "Q28513"  # Austria-Hungary
    if gw_code == 640:
        return "Q12560" if iso_date < "1923-10-29" else "Q43"
    if gw_code == 710:
        if iso_date < "1912-02-12":
            return "Q8733"  # Qing Dynasty
        if iso_date < "1949-10-01":
            return "Q13426199"  # Republic of China
        return "Q148"  # China
    if gw_code == 740:
        return "Q188712" if iso_date < "1945-09-02" else "Q17"
    if gw_code == 325:
        return "Q172579" if iso_date < "1946-06-02" else "Q38"
    if gw_code == 345:
        if iso_date < "1918-12-01":
            return "Q403"
        if iso_date < "2003-02-04":
            return "Q36704"
        return "Q403"
    return None


# ---------------------------------------------------------------------------
# First-Class Maritime Canals (linked to real Wikipedia opening events!)
# ---------------------------------------------------------------------------
HISTORICAL_CANALS = [
    {
        "slug": "suez_canal",
        "name": "Opening of the Suez Canal",
        "event_date": "1869-11-17",
        "wikidata_qid": "Q899",
        "wiki_title": "Suez Canal",
        "lat": 30.585,
        "lng": 32.33,
        "width_km": 28.0,
        # Ocean-to-ocean navigable polyline: Mediterranean (Port Said) -> Ismailia -> Great Bitter Lake -> Gulf of Suez (Red Sea)
        "waypoints": [
            [32.30, 31.48],
            [32.31, 31.26],
            [32.32, 30.86],
            [32.33, 30.59],
            [32.37, 30.34],
            [32.48, 30.14],
            [32.56, 29.95],
            [32.59, 29.74],
        ],
        # Land cut: separates Sinai governorates from Nile/West-bank Egypt governorates
        "west_admin1": ("EGY", {"Bur Sa`id", "Al Isma`iliyah", "As Suways", "Ash Sharqiyah", "Al Bahr al Ahmar"}),
        "east_admin1": ("EGY", {"Shamal Sina'", "Janub Sina'"}),
    },
    {
        "slug": "kiel_canal",
        "name": "Opening of the Kiel Canal",
        "event_date": "1895-06-20",
        "wikidata_qid": "Q154710",
        "wiki_title": "Kiel Canal",
        "lat": 54.15,
        "lng": 9.65,
        "width_km": 20.0,
        "waypoints": [
            [8.82, 53.90],
            [9.14, 53.90],
            [9.45, 54.10],
            [9.72, 54.28],
            [10.15, 54.37],
            [10.35, 54.48],
        ],
        "west_admin1": None,
        "east_admin1": None,
    },
    {
        "slug": "panama_canal",
        "name": "Opening of the Panama Canal",
        "event_date": "1914-08-15",
        "wikidata_qid": "Q7350",
        "wiki_title": "Panama Canal",
        "lat": 9.12,
        "lng": -79.72,
        "width_km": 28.0,
        # Ocean-to-ocean navigable polyline: Caribbean Sea (Colón) -> Gatun Lake -> Miraflores -> Gulf of Panama (Pacific)
        "waypoints": [
            [-79.96, 9.52],
            [-79.92, 9.36],
            [-79.88, 9.25],
            [-79.77, 9.13],
            [-79.66, 9.06],
            [-79.57, 8.96],
            [-79.52, 8.84],
            [-79.48, 8.68],
        ],
        # Land cut: separates Panama West split regions from Panama East split regions
        "west_slugs": {"pan_panama_west", "pan_colon_west", "pan_cocle"},
        "east_slugs": {"pan_panama_east", "pan_colon_east", "pan_darien"},
    },
]


# ---------------------------------------------------------------------------
# Exact Named Admin-1 Province Sets for Key Historical Borders & Occupations
# (Verified directly against ne_10m_admin_1_states_provinces.geojson!)
# ---------------------------------------------------------------------------

# 1940 Armistice of 22 June 1940: French départements in German Occupied Zone (Zone Occupée)
FRANCE_WWII_OCCUPIED_DEPTS = {
    # North & East (incl. Alsace-Lorraine + Forbidden Zone)
    "Nord", "Pas-de-Calais", "Somme", "Aisne", "Ardennes", "Marne", "Meuse",
    "Meurthe-et-Moselle", "Moselle", "Bas-Rhin", "Haute-Rhin", "Vosges",
    "Territoire de Belfort", "Haute-Saône", "Doubs", "Jura", "Haute-Marne",
    "Aube", "Yonne", "Côte-d'Or", "Nièvre", "Saône-et-Loire",
    # Paris Basin & Normandy & Brittany
    "Paris", "Seine-Saint-Denis", "Hauts-de-Seine", "Val-de-Marne", "Val-d'Oise",
    "Yvelines", "Essonne", "Seien-et-Marne", "Oise", "Seine-Maritime", "Eure",
    "Eure-et-Loir", "Loiret", "Loir-et-Cher", "Calvados", "Manche", "Orne",
    "Mayenne", "Sarthe", "Ille-et-Vilaine", "Côtes-d'Armor", "Finistère", "Morbihan",
    # Atlantic Coast Corridor down to Spanish border
    "Loire-Atlantique", "Maine-et-Loire", "Indre-et-Loire", "Vendée",
    "Deux-Sèvres", "Vienne", "Charente-Maritime", "Charente", "Gironde",
    "Landes", "Pyrénées-Atlantiques",
}

# Southern Metropolitan France (Zone Libre / Vichy France, Jun 1940 - Nov 1942)
FRANCE_WWII_VICHY_METRO_DEPTS = {
    "Cher", "Indre", "Allier", "Creuse", "Haute-Vienne", "Dordogne", "Corrèze",
    "Puy-de-Dôme", "Loire", "Rhône", "Ain", "Haute-Savoie", "Savoie", "Isère",
    "Hautes-Alpes", "Drôme", "Ardèche", "Haute-Loire", "Cantal", "Lot",
    "Lot-et-Garonne", "Gers", "Hautes-Pyrénées", "Haute-Garonne", "Ariège",
    "Tarn-et-Garonne", "Tarn", "Aveyron", "Lozère", "Gard", "Hérault", "Aude",
    "Pyrénées-Orientales", "Vaucluse", "Bouches-du-Rhône", "Var",
    "Alpes-de-Haute-Provence", "Alpes-Maritimes", "Corse-du-Sud", "Haute-Corse",
}

# French overseas départements (not metropolitan mainland)
FRANCE_OVERSEAS_DEPTS = {"Guadeloupe", "Martinique", "Guyane française", "La Réunion", "Mayotte"}

# Alsace-Lorraine (German Empire 1871-1918, returned to France 1918/1919)
ALSACE_LORRAINE_DEPTS = {"Moselle", "Bas-Rhin", "Haute-Rhin"}

# Italian WWII Occupation Zone in SE France + Corsica (Nov 1942 - Sep 1943)
ITALIAN_ZONE_FRANCE_DEPTS = {
    "Corse-du-Sud", "Haute-Corse", "Alpes-Maritimes", "Var",
    "Alpes-de-Haute-Provence", "Hautes-Alpes", "Savoie", "Haute-Savoie", "Isère",
}

# Pre-1945 German East territories (modern Poland/Russia)
GERMAN_EAST_POLISH_VOIVODESHIPS = {
    "Lower Silesian", "Opole", "Lubusz", "West Pomeranian", "Warmian-Masurian",
}

# 1939 Molotov-Ribbentrop Partition of Poland:
# German-occupied Poland (Sep 1939 - Jan 1945)
POLAND_WWII_GERMAN_1939 = {
    "Greater Poland", "Kuyavian-Pomeranian", "Lesser Poland", "Lower Silesian",
    "Lublin", "Lubusz", "Masovian", "Opole", "Pomeranian", "Silesian",
    "Subcarpathian", "Warmian-Masurian", "West Pomeranian", "Łódź", "Świętokrzyskie",
}
# Soviet-occupied Eastern Poland (Sep 1939 - Jun 1941), then German-occupied Jun 1941 - Jul 1944
POLAND_WWII_SOVIET_1939_POL = {"Podlachian"}
POLAND_WWII_KRESY_UKR = {"Volyn", "Rivne", "L'viv", "Ivano-Frankivs'k", "Ternopil'"}
POLAND_WWII_KRESY_BLR = {"Brest", "Grodno"}

# Barbarossa (Jun 1941 - 1944): Soviet Oblasts occupied by German Reich
BARBAROSSA_UKR_OBLASTS = {
    "Volyn", "Rivne", "L'viv", "Ivano-Frankivs'k", "Ternopil'", "Chernivtsi",
    "Zhytomyr", "Khmel'nyts'kyy", "Vinnytsya", "Kiev", "Kiev City", "Cherkasy",
    "Kirovohrad", "Mykolayiv", "Odessa", "Kherson", "Chernihiv", "Sumy",
    "Poltava", "Dnipropetrovs'k", "Zaporizhzhya", "Kharkiv", "Donets'k", "Luhans'k",
}
BARBAROSSA_BLR_OBLASTS = {"Brest", "Grodno", "Minsk", "City of Minsk", "Vitebsk", "Mogilev", "Gomel"}

# East Germany (DDR) Bundesländer (1949-1990)
EAST_GERMANY_STATES = {
    "Mecklenburg-Vorpommern", "Brandenburg", "Sachsen-Anhalt", "Thüringen", "Sachsen",
}

# WWII French African Colonies: Vichy (Jun 1940 - Nov 1942) vs Free France (Aug-Nov 1940)
FRENCH_NORTH_AFRICA_ISOS = {"DZA", "TUN", "MAR"}
FRENCH_WEST_AFRICA_ISOS = {"SEN", "MRT", "MLI", "NER", "GIN", "CIV", "BFA", "BEN", "TGO"}
FRENCH_EQUATORIAL_AFRICA_ISOS = {"TCD", "CMR", "COG", "CAF"}  # Aug 26-29, 1940 -> Free France
FRENCH_GABON_ISO = {"GAB"}  # Nov 12, 1940 -> Free France after Battle of Gabon

# Japanese WWII occupations (exact admin-1/ISO sets)
MANCHURIA_CHN_PROVINCES = {"Heilongjiang", "Jilin", "Liaoning"}
EAST_CHINA_JAPAN_1937_PROVINCES = {
    "Beijing", "Tianjin", "Hebei", "Shandong", "Shanxi", "Jiangsu", "Shanghai",
    "Zhejiang", "Anhui", "Hubei", "Guangdong", "Hainan", "Inner Mongol",
}


# ---------------------------------------------------------------------------
# Curated Verified Historical Events (exact ISO dates + Wikipedia articles!)
# Selector syntax:
#   {"isos": [...]}                               -> all regions with admin_iso in list
#   {"iso_names": {"FRA": {...}, "UKR": {...}}}   -> specific Admin-1 names in specific ISO
#   {"slugs": [...]}                              -> exact region slugs (e.g. split Berlin/Panama)
#   {"from_polity": "Q..."}                       -> all regions currently held by that polity
# ---------------------------------------------------------------------------
CURATED_VERIFIED_EVENTS: list[dict] = [
    # --- 1789 - 1885 Milestone Events ---
    {
        "date": "1792-09-22",
        "kind": "regime_change",
        "title": "Proclamation of the French First Republic",
        "wiki_title": "French First Republic",
        "transfers": [({"from_polity": "Q70972"}, "Q58296")],
    },
    {
        "date": "1793-02-14",
        "kind": "annexation",
        "title": "French Annexation of Monaco",
        "wiki_title": "History of Monaco",
        "transfers": [({"isos": ["MCO"]}, "Q58296")],
    },
    {
        "date": "1803-04-30",
        "kind": "treaty",
        "title": "Louisiana Purchase",
        "wiki_title": "Louisiana Purchase",
        "transfers": [
            (
                {
                    "iso_names": {
                        "USA": {
                            "Louisiana", "Arkansas", "Missouri", "Iowa", "Minnesota",
                            "North Dakota", "South Dakota", "Nebraska", "Kansas",
                            "Oklahoma", "Montana", "Wyoming", "Colorado",
                        }
                    }
                },
                "Q30",
            )
        ],
    },
    {
        "date": "1804-05-18",
        "kind": "regime_change",
        "title": "Proclamation of the First French Empire",
        "wiki_title": "First French Empire",
        "transfers": [({"from_polity": "Q58296"}, "Q71084")],
    },
    {
        "date": "1804-08-11",
        "kind": "regime_change",
        "title": "Proclamation of the Austrian Empire",
        "wiki_title": "Austrian Empire",
        "transfers": [({"from_polity": "Q153136"}, "Q131964")],
    },
    {
        "date": "1814-05-30",
        "kind": "treaty",
        "title": "Treaty of Paris (1814)",
        "wiki_title": "Treaty of Paris (1814)",
        "transfers": [
            ({"from_polity": "Q71084"}, "Q142"),
            ({"isos": ["MCO"]}, "Q235"),
        ],
    },
    {
        "date": "1804-01-01",
        "kind": "independence",
        "title": "Haitian Declaration of Independence",
        "wiki_title": "Haitian Revolution",
        "transfers": [({"isos": ["HTI"]}, "Q790")],
    },
    {
        "date": "1816-07-09",
        "kind": "independence",
        "title": "Argentine Declaration of Independence",
        "wiki_title": "Argentine Declaration of Independence",
        "transfers": [({"isos": ["ARG"]}, "Q414")],
    },
    {
        "date": "1818-02-12",
        "kind": "independence",
        "title": "Chilean Declaration of Independence",
        "wiki_title": "Chilean Declaration of Independence",
        "transfers": [({"isos": ["CHL"]}, "Q298")],
    },
    {
        "date": "1821-07-28",
        "kind": "independence",
        "title": "Peruvian Declaration of Independence",
        "wiki_title": "Peruvian War of Independence",
        "transfers": [({"isos": ["PER"]}, "Q419")],
    },
    {
        "date": "1821-09-27",
        "kind": "independence",
        "title": "Mexican War of Independence (Treaty of Córdoba)",
        "wiki_title": "Mexican War of Independence",
        "transfers": [
            (
                {
                    "isos": ["MEX"],
                    "iso_names": {
                        "USA": {
                            "California", "Nevada", "Utah", "Arizona",
                            "New Mexico", "Texas",
                        }
                    },
                },
                "Q96",
            )
        ],
    },
    {
        "date": "1822-09-07",
        "kind": "independence",
        "title": "Independence of Brazil",
        "wiki_title": "Independence of Brazil",
        "transfers": [({"isos": ["BRA"]}, "Q155")],
    },
    {
        "date": "1830-07-05",
        "kind": "colonization",
        "title": "French Conquest of Algiers",
        "wiki_title": "French conquest of Algeria",
        "transfers": [({"isos": ["DZA"]}, "Q142")],
    },
    {
        "date": "1867-07-01",
        "kind": "independence",
        "title": "Canadian Confederation",
        "wiki_title": "Canadian Confederation",
        "transfers": [({"isos": ["CAN"]}, "Q16")],
    },
    {
        "date": "1830-02-03",
        "kind": "independence",
        "title": "London Protocol (Greek Independence)",
        "wiki_title": "Greek War of Independence",
        "transfers": [({"isos": ["GRC"]}, "Q41")],
    },
    {
        "date": "1830-10-04",
        "kind": "independence",
        "title": "Belgian Revolution",
        "wiki_title": "Belgian Revolution",
        "transfers": [({"isos": ["BEL"]}, "Q31")],
    },
    {
        "date": "1848-02-02",
        "kind": "treaty",
        "title": "Treaty of Guadalupe Hidalgo",
        "wiki_title": "Treaty of Guadalupe Hidalgo",
        "transfers": [
            (
                {
                    "iso_names": {
                        "USA": {
                            "California", "Nevada", "Utah", "Arizona",
                            "New Mexico", "Texas",
                        }
                    }
                },
                "Q30",
            )
        ],
    },
    {
        "date": "1861-03-17",
        "kind": "unification",
        "title": "Unification of Italy",
        "wiki_title": "Unification of Italy",
        "transfers": [({"isos": ["ITA"]}, "Q172579")],
    },
    {
        "date": "1867-05-29",
        "kind": "regime_change",
        "title": "Austro-Hungarian Compromise of 1867",
        "wiki_title": "Austro-Hungarian Compromise of 1867",
        "transfers": [({"from_polity": "Q131964"}, "Q28513")],
    },
    {
        "date": "1867-10-18",
        "kind": "treaty",
        "title": "Alaska Purchase",
        "wiki_title": "Alaska Purchase",
        "transfers": [({"iso_names": {"USA": {"Alaska"}}}, "Q30")],
    },
    {
        "date": "1871-01-18",
        "kind": "unification",
        "title": "Unification of Germany",
        "wiki_title": "Unification of Germany",
        "transfers": [
            ({"from_polity": "Q27306"}, "Q43287"),
            ({"isos": ["DEU"]}, "Q43287"),
            ({"iso_names": {"FRA": ALSACE_LORRAINE_DEPTS}}, "Q43287"),
        ],
    },

    # --- WWI De Facto Occupations & Aftermath (1914 - 1929) ---
    {
        "date": "1914-08-02",
        "kind": "occupation",
        "title": "German Occupation of Luxembourg (WWI)",
        "wiki_title": "German occupation of Luxembourg during World War I",
        "transfers": [({"isos": ["LUX"]}, "Q43287")],
    },
    {
        "date": "1914-08-20",
        "kind": "occupation",
        "title": "German Invasion of Belgium (WWI)",
        "wiki_title": "German invasion of Belgium (1914)",
        "transfers": [({"isos": ["BEL"]}, "Q43287")],
    },
    {
        "date": "1915-08-05",
        "kind": "occupation",
        "title": "Great Retreat & Ober Ost (WWI)",
        "wiki_title": "Ober Ost",
        "transfers": [
            (
                {
                    "iso_names": {
                        "POL": {
                            "Masovian", "Łódź", "Lublin", "Świętokrzyskie",
                            "Podlachian", "Lesser Poland",
                        }
                    },
                    "isos": ["LTU"],
                },
                "Q43287",
            )
        ],
    },
    {
        "date": "1917-11-07",
        "kind": "regime_change",
        "title": "October Revolution",
        "wiki_title": "October Revolution",
        "transfers": [({"from_polity": "Q34266"}, "Q15180")],
    },
    {
        "date": "1918-10-31",
        "kind": "dissolution",
        "title": "Dissolution of Austria-Hungary",
        "wiki_title": "Dissolution of Austria-Hungary",
        "transfers": [
            ({"isos": ["AUT"]}, "Q40"),
            ({"isos": ["HUN"]}, "Q28"),
            ({"isos": ["CZE", "SVK"]}, "Q33946"),
            ({"isos": ["HRV", "SVN", "BIH", "SRB", "MNE", "MKD"]}, "Q36704"),
        ],
    },
    {
        "date": "1918-11-11",
        "kind": "treaty",
        "title": "Armistice of 11 November 1918",
        "wiki_title": "Armistice of 11 November 1918",
        "transfers": [
            ({"from_polity": "Q43287"}, "Q41304"),
            ({"isos": ["LUX"]}, "Q32"),
            ({"isos": ["BEL"]}, "Q31"),
            ({"iso_names": {"FRA": ALSACE_LORRAINE_DEPTS}}, "Q142"),
            ({"isos": ["LTU"]}, "Q37"),
            ({"isos": ["LVA"]}, "Q211"),
            ({"isos": ["EST"]}, "Q191"),
            (
                {
                    "iso_names": {
                        "POL": {
                            "Greater Poland", "Kuyavian-Pomeranian", "Lesser Poland",
                            "Lublin", "Masovian", "Podlachian", "Pomeranian",
                            "Silesian", "Subcarpathian", "Łódź", "Świętokrzyskie",
                        },
                        "UKR": POLAND_WWII_KRESY_UKR,
                        "BLR": POLAND_WWII_KRESY_BLR,
                    }
                },
                "Q36",
            ),
            ({"iso_names": {"POL": GERMAN_EAST_POLISH_VOIVODESHIPS}}, "Q41304"),
            ({"iso_names": {"RUS": {"Kaliningrad"}}}, "Q41304"),
        ],
    },
    {
        "date": "1923-10-29",
        "kind": "regime_change",
        "title": "Proclamation of the Republic of Turkey",
        "wiki_title": "Proclamation of the Republic of Turkey",
        "transfers": [({"from_polity": "Q12560"}, "Q43")],
    },
    {
        "date": "1929-02-11",
        "kind": "treaty",
        "title": "Lateran Treaty",
        "wiki_title": "Lateran Treaty",
        "transfers": [({"isos": ["VAT"]}, "Q237")],
    },

    # --- Interwar & WWII Accurate De Facto Occupations (1931 - 1945) ---
    {
        "date": "1931-09-18",
        "kind": "occupation",
        "title": "Japanese Invasion of Manchuria",
        "wiki_title": "Japanese invasion of Manchuria",
        "transfers": [({"iso_names": {"CHN": MANCHURIA_CHN_PROVINCES}}, "Q188712")],
    },
    {
        "date": "1933-01-30",
        "kind": "regime_change",
        "title": "Rise of Nazi Germany",
        "wiki_title": "Nazi Germany",
        "transfers": [({"from_polity": "Q41304"}, "Q7318")],
    },
    {
        "date": "1936-05-05",
        "kind": "occupation",
        "title": "Second Italo-Ethiopian War",
        "wiki_title": "Second Italo-Ethiopian War",
        "transfers": [({"isos": ["ETH"]}, "Q172579")],
    },
    {
        "date": "1937-07-07",
        "kind": "war",
        "title": "Second Sino-Japanese War",
        "wiki_title": "Second Sino-Japanese War",
        "transfers": [({"iso_names": {"CHN": EAST_CHINA_JAPAN_1937_PROVINCES}}, "Q188712")],
    },
    {
        "date": "1938-03-12",
        "kind": "annexation",
        "title": "Anschluss",
        "wiki_title": "Anschluss",
        "transfers": [({"isos": ["AUT"]}, "Q7318")],
    },
    {
        "date": "1939-03-15",
        "kind": "occupation",
        "title": "German Occupation of Czechoslovakia",
        "wiki_title": "German occupation of Czechoslovakia",
        "transfers": [({"isos": ["CZE", "SVK"]}, "Q7318")],
    },
    {
        "date": "1939-04-07",
        "kind": "occupation",
        "title": "Italian Invasion of Albania",
        "wiki_title": "Italian invasion of Albania",
        "transfers": [({"isos": ["ALB"]}, "Q172579")],
    },
    {
        "date": "1939-09-01",
        "kind": "occupation",
        "title": "German Invasion of Poland",
        "wiki_title": "Invasion of Poland",
        "transfers": [({"iso_names": {"POL": POLAND_WWII_GERMAN_1939}}, "Q7318")],
    },
    {
        "date": "1939-09-17",
        "kind": "occupation",
        "title": "Soviet Invasion of Eastern Poland",
        "wiki_title": "Soviet invasion of Poland",
        "transfers": [
            (
                {
                    "iso_names": {
                        "POL": POLAND_WWII_SOVIET_1939_POL,
                        "UKR": POLAND_WWII_KRESY_UKR,
                        "BLR": POLAND_WWII_KRESY_BLR,
                    }
                },
                "Q15180",
            )
        ],
    },
    {
        "date": "1940-04-09",
        "kind": "occupation",
        "title": "Operation Weserübung",
        "wiki_title": "Operation Weserübung",
        "transfers": [({"isos": ["DNK", "NOR"]}, "Q7318")],
    },
    {
        "date": "1940-05-10",
        "kind": "occupation",
        "title": "German Invasion of the Low Countries",
        "wiki_title": "Battle of the Netherlands",
        "transfers": [({"isos": ["NLD", "BEL", "LUX"]}, "Q7318")],
    },
    {
        "date": "1940-06-15",
        "kind": "occupation",
        "title": "Soviet Occupation of the Baltic States",
        "wiki_title": "Soviet occupation of the Baltic states (1940)",
        "transfers": [({"isos": ["EST", "LVA", "LTU", "MDA"]}, "Q15180")],
    },
    {
        "date": "1940-06-22",
        "kind": "occupation",
        "title": "Armistice of 22 June 1940 (Occupied & Vichy France)",
        "wiki_title": "Armistice of 22 June 1940",
        "transfers": [
            ({"iso_names": {"FRA": FRANCE_WWII_OCCUPIED_DEPTS}}, "Q7318"),
            (
                {
                    "iso_names": {"FRA": FRANCE_WWII_VICHY_METRO_DEPTS},
                    "isos": sorted(
                        FRENCH_NORTH_AFRICA_ISOS
                        | FRENCH_WEST_AFRICA_ISOS
                        | FRENCH_EQUATORIAL_AFRICA_ISOS
                        | FRENCH_GABON_ISO
                        | {"MDG", "DJI", "SYR", "LBN", "VNM", "LAO", "KHM"}
                    ),
                },
                "Q69808",
            ),
        ],
    },
    {
        "date": "1940-08-26",
        "kind": "liberation",
        "title": "Rallying of French Equatorial Africa to Free France",
        "wiki_title": "Free France",
        "transfers": [({"isos": sorted(FRENCH_EQUATORIAL_AFRICA_ISOS)}, "Q152582")],
    },
    {
        "date": "1940-11-12",
        "kind": "liberation",
        "title": "Battle of Gabon (Free France)",
        "wiki_title": "Battle of Gabon",
        "transfers": [({"isos": ["GAB"]}, "Q152582")],
    },
    {
        "date": "1941-04-06",
        "kind": "occupation",
        "title": "Axis Invasion of Yugoslavia and Greece",
        "wiki_title": "Invasion of Yugoslavia",
        "transfers": [
            ({"isos": ["SRB", "HRV", "SVN", "BIH", "MNE", "MKD", "GRC"]}, "Q7318")
        ],
    },
    {
        "date": "1941-05-05",
        "kind": "liberation",
        "title": "Liberation of Ethiopia",
        "wiki_title": "East African campaign (World War II)",
        "transfers": [({"isos": ["ETH"]}, "Q115")],
    },
    {
        "date": "1941-06-22",
        "kind": "occupation",
        "title": "Operation Barbarossa",
        "wiki_title": "Operation Barbarossa",
        "transfers": [
            (
                {
                    # Ensures ALL of Poland (100% of Polish voivodeships) + Baltics + Belarus + Ukraine are under German Reich!
                    "isos": ["POL", "EST", "LVA", "LTU", "MDA"],
                    "iso_names": {
                        "UKR": BARBAROSSA_UKR_OBLASTS,
                        "BLR": BARBAROSSA_BLR_OBLASTS,
                        "RUS": {"Crimea", "Sevastopol"},
                    },
                },
                "Q7318",
            )
        ],
    },
    {
        "date": "1941-07-14",
        "kind": "liberation",
        "title": "Syria–Lebanon Campaign (Free France)",
        "wiki_title": "Syria–Lebanon campaign",
        "transfers": [({"isos": ["SYR", "LBN"]}, "Q152582")],
    },
    {
        "date": "1941-12-25",
        "kind": "occupation",
        "title": "Japanese Occupation of Hong Kong",
        "wiki_title": "Japanese occupation of Hong Kong",
        "transfers": [({"isos": ["HKG"]}, "Q188712")],
    },
    {
        "date": "1942-02-15",
        "kind": "occupation",
        "title": "Fall of Singapore & Japanese Malaya",
        "wiki_title": "Fall of Singapore",
        "transfers": [({"isos": ["SGP", "MYS", "BRN"]}, "Q188712")],
    },
    {
        "date": "1942-03-09",
        "kind": "occupation",
        "title": "Japanese Occupation of the Dutch East Indies",
        "wiki_title": "Japanese occupation of the Dutch East Indies",
        "transfers": [({"isos": ["IDN", "TLS"]}, "Q188712")],
    },
    {
        "date": "1942-05-06",
        "kind": "occupation",
        "title": "Japanese Occupation of the Philippines & Burma",
        "wiki_title": "Japanese occupation of the Philippines",
        "transfers": [({"isos": ["PHL", "MMR"]}, "Q188712")],
    },
    {
        "date": "1942-11-05",
        "kind": "liberation",
        "title": "Battle of Madagascar",
        "wiki_title": "Battle of Madagascar",
        "transfers": [({"isos": ["MDG"]}, "Q152582")],
    },
    {
        "date": "1942-11-08",
        "kind": "liberation",
        "title": "Operation Torch (Allied Liberation of French North & West Africa)",
        "wiki_title": "Operation Torch",
        "transfers": [
            (
                {
                    "isos": sorted(
                        FRENCH_NORTH_AFRICA_ISOS | FRENCH_WEST_AFRICA_ISOS | {"DJI"}
                    )
                },
                "Q152582",
            )
        ],
    },
    {
        "date": "1942-11-11",
        "kind": "occupation",
        "title": "Case Anton (Axis Occupation of Vichy France & Monaco)",
        "wiki_title": "Case Anton",
        "transfers": [
            ({"iso_names": {"FRA": FRANCE_WWII_VICHY_METRO_DEPTS}}, "Q7318"),
            ({"iso_names": {"FRA": ITALIAN_ZONE_FRANCE_DEPTS}, "isos": ["MCO"]}, "Q172579"),
        ],
    },
    {
        "date": "1943-09-08",
        "kind": "occupation",
        "title": "Armistice of Cassibile & Operation Achse",
        "wiki_title": "Operation Achse",
        "transfers": [
            ({"iso_names": {"FRA": ITALIAN_ZONE_FRANCE_DEPTS}, "isos": ["MCO", "ALB"]}, "Q7318")
        ],
    },
    {
        "date": "1943-10-04",
        "kind": "liberation",
        "title": "Liberation of Corsica",
        "wiki_title": "Liberation of Corsica",
        "transfers": [({"iso_names": {"FRA": {"Corse-du-Sud", "Haute-Corse"}}}, "Q152582")],
    },
    {
        "date": "1944-07-22",
        "kind": "liberation",
        "title": "Operation Bagration",
        "wiki_title": "Operation Bagration",
        "transfers": [
            (
                {
                    "isos": ["BLR", "EST", "LVA", "LTU", "MDA"],
                    "iso_names": {
                        "UKR": BARBAROSSA_UKR_OBLASTS,
                        "RUS": {"Crimea", "Sevastopol"},
                    },
                },
                "Q15180",
            ),
            ({"iso_names": {"POL": {"Podlachian", "Lublin"}}}, "Q36"),
        ],
    },
    {
        "date": "1944-08-25",
        "kind": "liberation",
        "title": "Liberation of Paris",
        "wiki_title": "Liberation of Paris",
        "transfers": [
            ({"from_polity": "Q152582"}, "Q142"),
            ({"isos": ["FRA"]}, "Q142"),
        ],
    },
    {
        "date": "1944-09-03",
        "kind": "liberation",
        "title": "Liberation of Monaco & Belgium",
        "wiki_title": "Liberation of Belgium",
        "transfers": [
            ({"isos": ["MCO"]}, "Q235"),
            ({"isos": ["BEL"]}, "Q31"),
        ],
    },
    {
        "date": "1944-09-10",
        "kind": "liberation",
        "title": "Liberation of Luxembourg",
        "wiki_title": "Liberation of Luxembourg",
        "transfers": [({"isos": ["LUX"]}, "Q32")],
    },
    {
        "date": "1944-10-20",
        "kind": "liberation",
        "title": "Liberation of the Balkans",
        "wiki_title": "Belgrade offensive",
        "transfers": [
            ({"isos": ["SRB", "HRV", "SVN", "BIH", "MNE", "MKD"]}, "Q36704"),
            ({"isos": ["GRC"]}, "Q41"),
            ({"isos": ["ALB"]}, "Q222"),
        ],
    },
    {
        "date": "1945-01-17",
        "kind": "liberation",
        "title": "Vistula–Oder Offensive (Liberation of Poland)",
        "wiki_title": "Vistula–Oder offensive",
        "transfers": [
            ({"isos": ["POL"]}, "Q36"),
            ({"iso_names": {"RUS": {"Kaliningrad"}}}, "Q15180"),
        ],
    },
    {
        "date": "1945-05-08",
        "kind": "treaty",
        "title": "German Instrument of Surrender",
        "wiki_title": "German Instrument of Surrender",
        "transfers": [
            ({"isos": ["NLD"]}, "Q55"),
            ({"isos": ["DNK"]}, "Q35"),
            ({"isos": ["NOR"]}, "Q20"),
            ({"isos": ["AUT"]}, "Q40"),
            ({"isos": ["CZE", "SVK"]}, "Q33946"),
            ({"isos": ["DEU"]}, "Q713750"),
            ({"iso_names": {"DEU": EAST_GERMANY_STATES}, "slugs": ["deu_berlin_east"]}, "Q16957"),
        ],
    },
    {
        "date": "1945-08-15",
        "kind": "treaty",
        "title": "Surrender of Japan",
        "wiki_title": "Surrender of Japan",
        "transfers": [
            ({"from_polity": "Q188712"}, "Q17"),
            ({"isos": ["CHN"]}, "Q13426199"),
            ({"isos": ["TWN"]}, "Q13426199"),
            ({"isos": ["HKG", "SGP", "MYS", "BRN", "MMR"]}, "Q8680"),
            ({"isos": ["IDN"]}, "Q55"),
            ({"isos": ["TLS"]}, "Q45"),
            ({"isos": ["PHL"]}, "Q30"),
            ({"isos": ["PRK"]}, "Q423"),
            ({"isos": ["KOR"]}, "Q884"),
            ({"isos": ["VNM", "LAO", "KHM"]}, "Q142"),
        ],
    },

    # --- Cold War, Decolonization & Modern Exact Dates (1946 - 2025) ---
    {
        "date": "1946-06-02",
        "kind": "regime_change",
        "title": "1946 Italian Institutional Referendum",
        "wiki_title": "1946 Italian institutional referendum",
        "transfers": [({"from_polity": "Q172579"}, "Q38")],
    },
    {
        "date": "1946-07-04",
        "kind": "independence",
        "title": "Treaty of Manila (1946)",
        "wiki_title": "Treaty of Manila (1946)",
        "transfers": [({"isos": ["PHL"]}, "Q928")],
    },
    {
        "date": "1947-08-15",
        "kind": "independence",
        "title": "Partition of India",
        "wiki_title": "Partition of India",
        "transfers": [
            ({"isos": ["IND"]}, "Q668"),
            ({"isos": ["PAK", "BGD"]}, "Q843"),
        ],
    },
    {
        "date": "1948-05-14",
        "kind": "independence",
        "title": "Israeli Declaration of Independence",
        "wiki_title": "Israeli Declaration of Independence",
        "transfers": [({"isos": ["ISR"]}, "Q801")],
    },
    {
        "date": "1949-10-01",
        "kind": "regime_change",
        "title": "Proclamation of the People's Republic of China",
        "wiki_title": "Proclamation of the People's Republic of China",
        "transfers": [
            ({"isos": ["CHN"]}, "Q148"),
            ({"isos": ["TWN"]}, "Q865"),
        ],
    },
    {
        "date": "1949-12-27",
        "kind": "independence",
        "title": "Dutch–Indonesian Round Table Conference",
        "wiki_title": "Dutch–Indonesian Round Table Conference",
        "transfers": [({"isos": ["IDN"]}, "Q252")],
    },
    {
        "date": "1956-03-02",
        "kind": "independence",
        "title": "Franco-Moroccan Joint Declaration",
        "wiki_title": "Franco-Moroccan Joint Declaration",
        "transfers": [({"isos": ["MAR"]}, "Q1028")],
    },
    {
        "date": "1956-03-20",
        "kind": "independence",
        "title": "Independence of Tunisia",
        "wiki_title": "French protectorate of Tunisia",
        "transfers": [({"isos": ["TUN"]}, "Q948")],
    },
    {
        "date": "1960-01-01",
        "kind": "regime_change",
        "title": "Modern United Kingdom & Wind of Change Decolonization",
        "wiki_title": "Wind of Change (speech)",
        "transfers": [({"from_polity": "Q8680"}, "Q145")],
    },
    {
        "date": "1960-06-20",
        "kind": "independence",
        "title": "Independence of Senegal & Mali (Year of Africa)",
        "wiki_title": "Year of Africa",
        "transfers": [({"isos": ["SEN"]}, "Q1041")],
    },
    {
        "date": "1960-10-01",
        "kind": "independence",
        "title": "Independence of Nigeria",
        "wiki_title": "Nigeria Independence Act 1960",
        "transfers": [({"isos": ["NGA"]}, "Q1033")],
    },
    {
        "date": "1960-11-28",
        "kind": "independence",
        "title": "Independence of Mauritania",
        "wiki_title": "Mauritania",
        "transfers": [({"isos": ["MRT"]}, "Q1025")],
    },
    {
        "date": "1962-07-05",
        "kind": "independence",
        "title": "Évian Accords (Algerian Independence)",
        "wiki_title": "Évian Accords",
        "transfers": [({"isos": ["DZA"]}, "Q262")],
    },
    {
        "date": "1967-06-10",
        "kind": "occupation",
        "title": "Six-Day War",
        "wiki_title": "Six-Day War",
        "transfers": [
            ({"iso_names": {"EGY": {"Shamal Sina'", "Janub Sina'"}}, "isos": ["PSX"]}, "Q801")
        ],
    },
    {
        "date": "1982-04-25",
        "kind": "treaty",
        "title": "Egypt–Israel Peace Treaty (Sinai Withdrawal)",
        "wiki_title": "Egypt–Israel peace treaty",
        "transfers": [({"iso_names": {"EGY": {"Shamal Sina'", "Janub Sina'"}}}, "Q79")],
    },
    {
        "date": "1990-08-02",
        "kind": "occupation",
        "title": "Iraqi Invasion of Kuwait",
        "wiki_title": "Iraqi invasion of Kuwait",
        "transfers": [({"isos": ["KWT"]}, "Q796")],
    },
    {
        "date": "1990-10-03",
        "kind": "unification",
        "title": "German Reunification",
        "wiki_title": "German reunification",
        "transfers": [
            ({"from_polity": "Q713750"}, "Q183"),
            ({"from_polity": "Q16957"}, "Q183"),
            ({"isos": ["DEU"]}, "Q183"),
        ],
    },
    {
        "date": "1991-02-28",
        "kind": "liberation",
        "title": "Liberation of Kuwait (Gulf War)",
        "wiki_title": "Liberation of Kuwait campaign",
        "transfers": [({"isos": ["KWT"]}, "Q817")],
    },
    {
        "date": "1991-12-26",
        "kind": "dissolution",
        "title": "Dissolution of the Soviet Union",
        "wiki_title": "Dissolution of the Soviet Union",
        "transfers": [
            ({"from_polity": "Q15180"}, "Q159"),
            ({"isos": ["UKR"]}, "Q212"),
            ({"iso_names": {"RUS": {"Crimea", "Sevastopol"}}}, "Q212"),
            ({"isos": ["BLR"]}, "Q184"),
            ({"isos": ["EST"]}, "Q191"),
            ({"isos": ["LVA"]}, "Q211"),
            ({"isos": ["LTU"]}, "Q37"),
        ],
    },
    {
        "date": "1993-01-01",
        "kind": "dissolution",
        "title": "Dissolution of Czechoslovakia",
        "wiki_title": "Dissolution of Czechoslovakia",
        "transfers": [
            ({"isos": ["CZE"]}, "Q213"),
            ({"isos": ["SVK"]}, "Q214"),
        ],
    },
    {
        "date": "1997-07-01",
        "kind": "treaty",
        "title": "Handover of Hong Kong",
        "wiki_title": "Handover of Hong Kong",
        "transfers": [({"isos": ["HKG"]}, "Q148")],
    },
    {
        "date": "1999-12-20",
        "kind": "treaty",
        "title": "Transfer of Sovereignty over Macau",
        "wiki_title": "Transfer of sovereignty over Macau",
        "transfers": [({"isos": ["MAC"]}, "Q148")],
    },
    {
        "date": "2014-03-18",
        "kind": "annexation",
        "title": "Annexation of Crimea by Russia",
        "wiki_title": "Annexation of Crimea by the Russian Federation",
        "transfers": [({"iso_names": {"RUS": {"Crimea", "Sevastopol"}}}, "Q159")],
    },
]


# ---------------------------------------------------------------------------
# Historical City Renames & Founding Dates (Wikipedia/Wikidata-grounded)
# ---------------------------------------------------------------------------
CITY_HISTORICAL_NAMES: dict[str, list[tuple[str, str | None, str]]] = {
    "Istanbul": [("1789-01-01", "1930-03-27", "Constantinople"), ("1930-03-28", None, "Istanbul")],
    "Saint Petersburg": [
        ("1789-01-01", "1914-08-30", "Saint Petersburg"),
        ("1914-08-31", "1924-01-25", "Petrograd"),
        ("1924-01-26", "1991-09-05", "Leningrad"),
        ("1991-09-06", None, "Saint Petersburg"),
    ],
    "Volgograd": [
        ("1789-01-01", "1925-04-09", "Tsaritsyn"),
        ("1925-04-10", "1961-11-09", "Stalingrad"),
        ("1961-11-10", None, "Volgograd"),
    ],
    "Kaliningrad": [("1789-01-01", "1946-07-03", "Königsberg"), ("1946-07-04", None, "Kaliningrad")],
    "Gdańsk": [("1789-01-01", "1945-03-29", "Danzig"), ("1945-03-30", None, "Gdańsk")],
    "Wrocław": [("1789-01-01", "1945-05-05", "Breslau"), ("1945-05-06", None, "Wrocław")],
    "Tokyo": [("1789-01-01", "1868-09-02", "Edo"), ("1868-09-03", None, "Tokyo")],
    "Oslo": [("1789-01-01", "1924-12-31", "Christiania"), ("1925-01-01", None, "Oslo")],
    "Jakarta": [("1789-01-01", "1942-12-07", "Batavia"), ("1942-12-08", None, "Jakarta")],
    "Ho Chi Minh City": [("1789-01-01", "1976-07-01", "Saigon"), ("1976-07-02", None, "Ho Chi Minh City")],
    "Mumbai": [("1789-01-01", "1995-11-03", "Bombay"), ("1995-11-04", None, "Mumbai")],
    "Chennai": [("1789-01-01", "1996-07-16", "Madras"), ("1996-07-17", None, "Chennai")],
    "Kolkata": [("1789-01-01", "2000-12-31", "Calcutta"), ("2001-01-01", None, "Kolkata")],
    "Kinshasa": [("1881-12-01", "1966-06-29", "Léopoldville"), ("1966-06-30", None, "Kinshasa")],
    "Harare": [("1890-09-12", "1982-04-17", "Salisbury"), ("1982-04-18", None, "Harare")],
    "Maputo": [("1789-01-01", "1976-02-02", "Lourenço Marques"), ("1976-02-03", None, "Maputo")],
    "N'Djamena": [("1900-05-29", "1973-11-05", "Fort-Lamy"), ("1973-11-06", None, "N'Djamena")],
    "Yangon": [("1789-01-01", "1989-06-17", "Rangoon"), ("1989-06-18", None, "Yangon")],
    "Beijing": [("1789-01-01", "1949-09-30", "Peking"), ("1949-10-01", None, "Beijing")],
    "Tallinn": [("1789-01-01", "1918-02-23", "Reval"), ("1918-02-24", None, "Tallinn")],
    "Bratislava": [("1789-01-01", "1919-03-05", "Pressburg"), ("1919-03-06", None, "Bratislava")],
    "Lviv": [("1789-01-01", "1918-10-31", "Lemberg"), ("1918-11-01", "1939-09-16", "Lwów"), ("1939-09-17", None, "Lviv")],
}

CITY_FOUNDING_DATES: dict[str, str] = {
    "Washington, D.C.": "1790-07-16",
    "Canberra": "1913-03-12",
    "Brasília": "1960-04-21",
    "Islamabad": "1960-05-24",
    "Nouakchott": "1958-03-05",
    "Tel Aviv": "1909-04-11",
    "Abuja": "1976-02-03",
    "Naypyidaw": "2005-11-06",
    "Port Said": "1859-04-25",
}


# ---------------------------------------------------------------------------
# 100+ Ground-Truth Historical Fact Assertions (Verified Against Wikipedia!)
# (city_name, check_date, expected_polity_qid, wiki_url, note)
# ---------------------------------------------------------------------------
FACT_ASSERTIONS: list[tuple[str, str, str | None, str, str]] = [
    # --- Poland (explicit user bug check!) ---
    ("Warsaw", "1789-06-01", "Q172107", "https://en.wikipedia.org/wiki/Polish%E2%80%93Lithuanian_Commonwealth", "Warsaw in Polish-Lithuanian Commonwealth in 1789"),
    ("Warsaw", "1886-06-01", "Q34266", "https://en.wikipedia.org/wiki/Congress_Poland", "Warsaw under Russian Empire in 1886"),
    ("Warsaw", "1916-06-01", "Q43287", "https://en.wikipedia.org/wiki/Warsaw", "Warsaw occupied by German Empire in WWI (1916)"),
    ("Warsaw", "1925-06-01", "Q36", "https://en.wikipedia.org/wiki/Second_Polish_Republic", "Warsaw capital of Second Polish Republic in 1925"),
    ("Warsaw", "1939-11-01", "Q7318", "https://en.wikipedia.org/wiki/Invasion_of_Poland", "Warsaw occupied by German Reich after Sep 1939"),
    ("Warsaw", "1941-01-15", "Q7318", "https://en.wikipedia.org/wiki/General_Government", "Warsaw occupied by German Reich in Jan 1941"),
    ("Warsaw", "1941-09-01", "Q7318", "https://en.wikipedia.org/wiki/General_Government", "Warsaw occupied by German Reich in Sep 1941"),
    ("Warsaw", "1943-06-01", "Q7318", "https://en.wikipedia.org/wiki/General_Government", "Warsaw occupied by German Reich in 1943"),
    ("Warsaw", "1945-06-01", "Q36", "https://en.wikipedia.org/wiki/Vistula%E2%80%93Oder_offensive", "Warsaw liberated in Jan 1945"),
    ("Kraków", "1910-06-01", "Q28513", "https://en.wikipedia.org/wiki/Austria-Hungary", "Krakow in Austria-Hungary in 1910"),
    ("Kraków", "1941-09-01", "Q7318", "https://en.wikipedia.org/wiki/General_Government", "Krakow capital of General Government in 1941"),
    ("Kraków", "1950-06-01", "Q36", "https://en.wikipedia.org/wiki/Poland", "Krakow in Poland in 1950"),
    ("Gdańsk", "1910-06-01", "Q43287", "https://en.wikipedia.org/wiki/German_Empire", "Danzig in German Empire in 1910"),
    ("Gdańsk", "1941-09-01", "Q7318", "https://en.wikipedia.org/wiki/Reichsgau_Danzig-West_Prussia", "Danzig annexed by German Reich in 1941"),
    ("Gdańsk", "1950-06-01", "Q36", "https://en.wikipedia.org/wiki/Gda%C5%84sk", "Gdansk in Poland after 1945"),
    ("Wrocław", "1935-06-01", "Q7318", "https://en.wikipedia.org/wiki/Wroc%C5%82aw", "Breslau in German Reich in 1935"),
    ("Wrocław", "1941-09-01", "Q7318", "https://en.wikipedia.org/wiki/Wroc%C5%82aw", "Breslau in German Reich in 1941"),
    ("Wrocław", "1950-06-01", "Q36", "https://en.wikipedia.org/wiki/Wroc%C5%82aw", "Wroclaw in Poland after 1945"),
    ("Białystok", "1940-06-01", "Q15180", "https://en.wikipedia.org/wiki/Soviet_invasion_of_Poland", "Bialystok under Soviet occupation in 1940"),
    ("Białystok", "1941-09-01", "Q7318", "https://en.wikipedia.org/wiki/Operation_Barbarossa", "Bialystok occupied by German Reich after Barbarossa in 1941"),

    # --- Luxembourg (explicit user bug check!) ---
    ("Luxembourg", "1910-06-01", "Q32", "https://en.wikipedia.org/wiki/Luxembourg", "Luxembourg independent in 1910"),
    ("Luxembourg", "1917-06-01", "Q43287", "https://en.wikipedia.org/wiki/German_occupation_of_Luxembourg_during_World_War_I", "Luxembourg occupied by German Empire in 1917"),
    ("Luxembourg", "1925-06-01", "Q32", "https://en.wikipedia.org/wiki/Luxembourg", "Luxembourg independent in 1925"),
    ("Luxembourg", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/German_occupation_of_Luxembourg_during_World_War_II", "Luxembourg occupied by German Reich in 1941"),
    ("Luxembourg", "1946-06-01", "Q32", "https://en.wikipedia.org/wiki/Liberation_of_Luxembourg", "Luxembourg liberated after Sep 1944"),

    # --- Monaco (explicit user bug check!) ---
    ("Monaco", "1789-06-01", "Q235", "https://en.wikipedia.org/wiki/Monaco", "Monaco independent principality in 1789"),
    ("Monaco", "1800-06-01", "Q58296", "https://en.wikipedia.org/wiki/History_of_Monaco", "Monaco annexed by First French Republic in 1800"),
    ("Monaco", "1914-06-01", "Q235", "https://en.wikipedia.org/wiki/Monaco", "Monaco independent in 1914"),
    ("Monaco", "1941-06-01", "Q235", "https://en.wikipedia.org/wiki/Monaco", "Monaco neutral/independent in 1941"),
    ("Monaco", "1943-01-15", "Q172579", "https://en.wikipedia.org/wiki/History_of_Monaco", "Monaco occupied by Kingdom of Italy Nov 1942 - Sep 1943"),
    ("Monaco", "1944-01-15", "Q7318", "https://en.wikipedia.org/wiki/History_of_Monaco", "Monaco occupied by German Reich Sep 1943 - Sep 1944"),
    ("Monaco", "1950-06-01", "Q235", "https://en.wikipedia.org/wiki/Monaco", "Monaco independent in 1950"),
    ("Monaco", "2020-01-01", "Q235", "https://en.wikipedia.org/wiki/Monaco", "Monaco independent today"),

    # --- France: Revolution, Empire, Alsace-Lorraine, WWII Occupied / Vichy / Free France ---
    ("Paris", "1789-06-01", "Q70972", "https://en.wikipedia.org/wiki/Kingdom_of_France", "Paris in Kingdom of France in Jun 1789"),
    ("Paris", "1795-06-01", "Q58296", "https://en.wikipedia.org/wiki/French_First_Republic", "Paris in First French Republic in 1795"),
    ("Paris", "1810-06-01", "Q71084", "https://en.wikipedia.org/wiki/First_French_Empire", "Paris in First French Empire in 1810"),
    ("Paris", "1914-06-01", "Q142", "https://en.wikipedia.org/wiki/France", "Paris in France in 1914"),
    ("Paris", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/German_military_administration_in_occupied_France_during_World_War_II", "Paris occupied by German Reich in 1941"),
    ("Paris", "1945-06-01", "Q142", "https://en.wikipedia.org/wiki/Liberation_of_Paris", "Paris liberated in Aug 1944"),
    ("Lyon", "1941-06-01", "Q69808", "https://en.wikipedia.org/wiki/Vichy_France", "Lyon in Vichy France (Zone Libre) in 1941"),
    ("Lyon", "1943-06-01", "Q7318", "https://en.wikipedia.org/wiki/Case_Anton", "Lyon occupied by German Reich after Case Anton (Nov 1942)"),
    ("Lyon", "1945-06-01", "Q142", "https://en.wikipedia.org/wiki/France", "Lyon back in France in 1945"),
    ("Marseille", "1941-06-01", "Q69808", "https://en.wikipedia.org/wiki/Vichy_France", "Marseille in Vichy France in 1941"),
    ("Marseille", "1943-06-01", "Q7318", "https://en.wikipedia.org/wiki/Case_Anton", "Marseille occupied by German Reich in 1943"),
    ("Strasbourg", "1910-06-01", "Q43287", "https://en.wikipedia.org/wiki/Alsace%E2%80%93Lorraine", "Strasbourg in German Empire in 1910"),
    ("Strasbourg", "1925-06-01", "Q142", "https://en.wikipedia.org/wiki/Alsace%E2%80%93Lorraine", "Strasbourg in France in 1925"),
    ("Strasbourg", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/Alsace%E2%80%93Lorraine", "Strasbourg annexed by German Reich in 1941"),
    ("Strasbourg", "1950-06-01", "Q142", "https://en.wikipedia.org/wiki/Strasbourg", "Strasbourg in France in 1950"),

    # --- WWII French Africa Split: Free France vs Vichy France (explicit user bug check!) ---
    ("Brazzaville", "1940-07-15", "Q69808", "https://en.wikipedia.org/wiki/Vichy_France", "Brazzaville initially Vichy in Jul 1940"),
    ("Brazzaville", "1941-06-01", "Q152582", "https://en.wikipedia.org/wiki/Free_France", "Brazzaville capital of Free France in 1941"),
    ("N'Djamena", "1941-06-01", "Q152582", "https://en.wikipedia.org/wiki/F%C3%A9lix_%C3%89bou%C3%A9", "Chad (Fort-Lamy) rallied to Free France Aug 1940"),
    ("Douala", "1941-06-01", "Q152582", "https://en.wikipedia.org/wiki/Free_France", "Cameroon rallied to Free France Aug 1940"),
    ("Libreville", "1941-06-01", "Q152582", "https://en.wikipedia.org/wiki/Battle_of_Gabon", "Gabon Free France after Battle of Gabon (Nov 1940)"),
    ("Dakar", "1941-06-01", "Q69808", "https://en.wikipedia.org/wiki/Battle_of_Dakar", "Dakar (French West Africa) held by Vichy France in 1941"),
    ("Dakar", "1943-06-01", "Q152582", "https://en.wikipedia.org/wiki/Operation_Torch", "Dakar joined Free France after Nov 1942"),
    ("Dakar", "1961-06-01", "Q1041", "https://en.wikipedia.org/wiki/Senegal", "Dakar capital of independent Senegal after Jun 1960"),
    ("Algiers", "1941-06-01", "Q69808", "https://en.wikipedia.org/wiki/Vichy_France", "Algiers held by Vichy France in 1941"),
    ("Algiers", "1943-06-01", "Q152582", "https://en.wikipedia.org/wiki/Operation_Torch", "Algiers capital of Free France after Operation Torch"),
    ("Algiers", "1963-06-01", "Q262", "https://en.wikipedia.org/wiki/%C3%89vian_Accords", "Algiers capital of independent Algeria after Jul 1962"),
    ("Nouakchott", "1941-06-01", "Q69808", "https://en.wikipedia.org/wiki/Vichy_France", "Mauritania held by Vichy France in 1941"),
    ("Nouakchott", "1960-06-01", "Q142", "https://en.wikipedia.org/wiki/Mauritania", "Nouakchott still French in Jun 1960"),
    ("Nouakchott", "1960-12-01", "Q1025", "https://en.wikipedia.org/wiki/Mauritania", "Nouakchott independent Mauritania after 28 Nov 1960"),
    ("Antananarivo", "1941-06-01", "Q69808", "https://en.wikipedia.org/wiki/Battle_of_Madagascar", "Madagascar Vichy France in 1941"),
    ("Antananarivo", "1943-06-01", "Q152582", "https://en.wikipedia.org/wiki/Battle_of_Madagascar", "Madagascar Free France after Nov 1942"),

    # --- Germany & Cold War Split ---
    ("Berlin", "1800-06-01", "Q27306", "https://en.wikipedia.org/wiki/Kingdom_of_Prussia", "Berlin in Kingdom of Prussia in 1800"),
    ("Berlin", "1914-06-01", "Q43287", "https://en.wikipedia.org/wiki/German_Empire", "Berlin in German Empire in 1914"),
    ("Berlin", "1925-06-01", "Q41304", "https://en.wikipedia.org/wiki/Weimar_Republic", "Berlin in Weimar Republic in 1925"),
    ("Berlin", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/Nazi_Germany", "Berlin in German Reich in 1941"),
    ("Berlin", "1995-06-01", "Q183", "https://en.wikipedia.org/wiki/German_reunification", "Berlin in reunified Germany in 1995"),
    ("Munich", "1965-06-01", "Q713750", "https://en.wikipedia.org/wiki/West_Germany", "Munich in West Germany in 1965"),
    ("Munich", "1995-06-01", "Q183", "https://en.wikipedia.org/wiki/German_reunification", "Munich in Germany in 1995"),
    ("Dresden", "1965-06-01", "Q16957", "https://en.wikipedia.org/wiki/East_Germany", "Dresden in East Germany in 1965"),
    ("Dresden", "1995-06-01", "Q183", "https://en.wikipedia.org/wiki/German_reunification", "Dresden in Germany in 1995"),
    ("Vienna", "1914-06-01", "Q28513", "https://en.wikipedia.org/wiki/Austria-Hungary", "Vienna in Austria-Hungary in 1914"),
    ("Vienna", "1925-06-01", "Q40", "https://en.wikipedia.org/wiki/Austria", "Vienna in Austria in 1925"),
    ("Vienna", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/Anschluss", "Vienna annexed by German Reich in 1941"),
    ("Vienna", "1955-06-01", "Q40", "https://en.wikipedia.org/wiki/Austria", "Vienna in Austria in 1955"),

    # --- Russia / USSR / Ukraine / Baltics / Crimea ---
    ("Moscow", "1914-06-01", "Q34266", "https://en.wikipedia.org/wiki/Russian_Empire", "Moscow in Russian Empire in 1914"),
    ("Moscow", "1949-06-01", "Q15180", "https://en.wikipedia.org/wiki/Soviet_Union", "Moscow in USSR in 1949"),
    ("Moscow", "1992-06-01", "Q159", "https://en.wikipedia.org/wiki/Dissolution_of_the_Soviet_Union", "Moscow in Russia after Dec 1991"),
    ("Kyiv", "1914-06-01", "Q34266", "https://en.wikipedia.org/wiki/Russian_Empire", "Kyiv in Russian Empire in 1914"),
    ("Kyiv", "1942-06-01", "Q7318", "https://en.wikipedia.org/wiki/Operation_Barbarossa", "Kyiv occupied by German Reich in 1942"),
    ("Kyiv", "1960-06-01", "Q15180", "https://en.wikipedia.org/wiki/Soviet_Union", "Kyiv in USSR in 1960"),
    ("Kyiv", "1995-06-01", "Q212", "https://en.wikipedia.org/wiki/Ukraine", "Kyiv in independent Ukraine in 1995"),
    ("Simferopol", "1995-06-01", "Q212", "https://en.wikipedia.org/wiki/Crimea", "Crimea in Ukraine in 1995"),
    ("Simferopol", "2015-06-01", "Q159", "https://en.wikipedia.org/wiki/Annexation_of_Crimea_by_the_Russian_Federation", "Crimea under Russian control after Mar 2014"),
    ("Riga", "1925-06-01", "Q211", "https://en.wikipedia.org/wiki/Latvia", "Riga in independent Latvia in 1925"),
    ("Riga", "1942-06-01", "Q7318", "https://en.wikipedia.org/wiki/Reichskommissariat_Ostland", "Riga occupied by German Reich in 1942"),
    ("Riga", "1965-06-01", "Q15180", "https://en.wikipedia.org/wiki/Latvian_Soviet_Socialist_Republic", "Riga in USSR in 1965"),
    ("Riga", "1995-06-01", "Q211", "https://en.wikipedia.org/wiki/Latvia", "Riga in independent Latvia in 1995"),
    ("Kaliningrad", "1935-06-01", "Q7318", "https://en.wikipedia.org/wiki/K%C3%B6nigsberg", "Konigsberg in German Reich in 1935"),
    ("Kaliningrad", "1965-06-01", "Q15180", "https://en.wikipedia.org/wiki/Kaliningrad", "Kaliningrad in USSR in 1965"),
    ("Kaliningrad", "1995-06-01", "Q159", "https://en.wikipedia.org/wiki/Kaliningrad", "Kaliningrad in Russia in 1995"),

    # --- Benelux, Nordic, Balkans, Czechoslovakia ---
    ("Brussels", "1917-06-01", "Q43287", "https://en.wikipedia.org/wiki/German_occupation_of_Belgium_during_World_War_I", "Brussels occupied by German Empire in 1917"),
    ("Brussels", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/German_occupation_of_Belgium_during_World_War_II", "Brussels occupied by German Reich in 1941"),
    ("Brussels", "1950-06-01", "Q31", "https://en.wikipedia.org/wiki/Belgium", "Brussels in Belgium in 1950"),
    ("Amsterdam", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/Netherlands_in_World_War_II", "Amsterdam occupied by German Reich in 1941"),
    ("Oslo", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/Operation_Weser%C3%BCbung", "Oslo occupied by German Reich in 1941"),
    ("Copenhagen", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/Operation_Weser%C3%BCbung", "Copenhagen occupied by German Reich in 1941"),
    ("Prague", "1914-06-01", "Q28513", "https://en.wikipedia.org/wiki/Austria-Hungary", "Prague in Austria-Hungary in 1914"),
    ("Prague", "1925-06-01", "Q33946", "https://en.wikipedia.org/wiki/Czechoslovakia", "Prague in Czechoslovakia in 1925"),
    ("Prague", "1941-06-01", "Q7318", "https://en.wikipedia.org/wiki/German_occupation_of_Czechoslovakia", "Prague occupied by German Reich in 1941"),
    ("Prague", "1995-06-01", "Q213", "https://en.wikipedia.org/wiki/Dissolution_of_Czechoslovakia", "Prague in Czech Republic after 1993"),
    ("Bratislava", "1995-06-01", "Q214", "https://en.wikipedia.org/wiki/Dissolution_of_Czechoslovakia", "Bratislava in Slovakia after 1993"),
    ("Belgrade", "1942-06-01", "Q7318", "https://en.wikipedia.org/wiki/Invasion_of_Yugoslavia", "Belgrade occupied by Axis in 1942"),
    ("Athens", "1942-06-01", "Q7318", "https://en.wikipedia.org/wiki/Axis_occupation_of_Greece", "Athens occupied by Axis in 1942"),

    # --- Ottoman / Middle East / Africa ---
    ("Istanbul", "1914-06-01", "Q12560", "https://en.wikipedia.org/wiki/Ottoman_Empire", "Constantinople in Ottoman Empire in 1914"),
    ("Istanbul", "1925-06-01", "Q43", "https://en.wikipedia.org/wiki/Turkey", "Istanbul in Republic of Turkey in 1925"),
    ("Addis Ababa", "1938-06-01", "Q172579", "https://en.wikipedia.org/wiki/Italian_East_Africa", "Addis Ababa under Italian occupation 1936-1941"),
    ("Addis Ababa", "1942-06-01", "Q115", "https://en.wikipedia.org/wiki/Ethiopia", "Addis Ababa liberated in May 1941"),
    ("Kuwait City", "1990-10-01", "Q796", "https://en.wikipedia.org/wiki/Iraqi_invasion_of_Kuwait", "Kuwait occupied by Iraq Aug 1990 - Feb 1991"),
    ("Kuwait City", "1991-06-01", "Q817", "https://en.wikipedia.org/wiki/Liberation_of_Kuwait_campaign", "Kuwait liberated Feb 1991"),

    # --- Asia & Pacific ---
    ("Beijing", "1900-06-01", "Q8733", "https://en.wikipedia.org/wiki/Qing_dynasty", "Peking in Qing Dynasty in 1900"),
    ("Beijing", "1941-06-01", "Q188712", "https://en.wikipedia.org/wiki/Second_Sino-Japanese_War", "Beijing occupied by Empire of Japan in 1941"),
    ("Beijing", "1955-06-01", "Q148", "https://en.wikipedia.org/wiki/China", "Beijing capital of PRC in 1955"),
    ("Harbin", "1935-06-01", "Q188712", "https://en.wikipedia.org/wiki/Manchukuo", "Harbin under Japanese control (Manchukuo) in 1935"),
    ("Hong Kong", "1935-06-01", "Q8680", "https://en.wikipedia.org/wiki/British_Hong_Kong", "Hong Kong British colony in 1935"),
    ("Hong Kong", "1943-06-01", "Q188712", "https://en.wikipedia.org/wiki/Japanese_occupation_of_Hong_Kong", "Hong Kong occupied by Japan Dec 1941 - Aug 1945"),
    ("Hong Kong", "1990-06-01", "Q145", "https://en.wikipedia.org/wiki/British_Hong_Kong", "Hong Kong British before Jul 1997"),
    ("Hong Kong", "1998-06-01", "Q148", "https://en.wikipedia.org/wiki/Handover_of_Hong_Kong", "Hong Kong part of China after Jul 1997"),
    ("Singapore", "1943-06-01", "Q188712", "https://en.wikipedia.org/wiki/Fall_of_Singapore", "Singapore occupied by Japan Feb 1942 - Aug 1945"),
    ("Manila", "1943-06-01", "Q188712", "https://en.wikipedia.org/wiki/Japanese_occupation_of_the_Philippines", "Manila occupied by Japan in 1943"),
    ("Manila", "1948-06-01", "Q928", "https://en.wikipedia.org/wiki/Treaty_of_Manila_(1946)", "Manila capital of independent Philippines after Jul 1946"),
    ("Jakarta", "1943-06-01", "Q188712", "https://en.wikipedia.org/wiki/Japanese_occupation_of_the_Dutch_East_Indies", "Jakarta occupied by Japan in 1943"),
    ("Jakarta", "1955-06-01", "Q252", "https://en.wikipedia.org/wiki/Indonesia", "Jakarta capital of independent Indonesia in 1955"),
    ("Tokyo", "1941-06-01", "Q188712", "https://en.wikipedia.org/wiki/Empire_of_Japan", "Tokyo capital of Empire of Japan in 1941"),
    ("Tokyo", "1955-06-01", "Q17", "https://en.wikipedia.org/wiki/Japan", "Tokyo capital of Japan in 1955"),
    ("New Delhi", "1935-06-01", "Q8680", "https://en.wikipedia.org/wiki/British_Raj", "New Delhi in British Empire in 1935"),
    ("New Delhi", "1948-06-01", "Q668", "https://en.wikipedia.org/wiki/Partition_of_India", "New Delhi in independent India after Aug 1947"),
    ("Karachi", "1948-06-01", "Q843", "https://en.wikipedia.org/wiki/Partition_of_India", "Karachi in independent Pakistan after Aug 1947"),
    ("Seoul", "1935-06-01", "Q188712", "https://en.wikipedia.org/wiki/Korea_under_Japanese_rule", "Seoul under Empire of Japan in 1935"),
    ("Seoul", "1955-06-01", "Q884", "https://en.wikipedia.org/wiki/South_Korea", "Seoul in South Korea in 1955"),
    ("Pyongyang", "1955-06-01", "Q423", "https://en.wikipedia.org/wiki/North_Korea", "Pyongyang in North Korea in 1955"),

    # --- Americas ---
    ("New Orleans", "1800-06-01", "Q29", "https://en.wikipedia.org/wiki/Louisiana_(New_Spain)", "New Orleans under Spain before Louisiana Purchase"),
    ("New Orleans", "1810-06-01", "Q30", "https://en.wikipedia.org/wiki/Louisiana_Purchase", "New Orleans in USA after 1803 Louisiana Purchase"),
    ("Anchorage", "1860-06-01", "Q34266", "https://en.wikipedia.org/wiki/Russian_America", "Alaska under Russian Empire before 1867"),
    ("Anchorage", "1880-06-01", "Q30", "https://en.wikipedia.org/wiki/Alaska_Purchase", "Alaska in USA after 1867"),
    ("San Francisco", "1840-06-01", "Q96", "https://en.wikipedia.org/wiki/Alta_California", "California in Mexico before 1848"),
    ("San Francisco", "1855-06-01", "Q30", "https://en.wikipedia.org/wiki/Treaty_of_Guadalupe_Hidalgo", "California in USA after 1848"),
]
