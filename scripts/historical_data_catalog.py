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
    # European historical states & microstates
    "lineage_valais": "#c75d4a",
    "lineage_geneva": "#cf9438",
    "lineage_bavaria": "#5798c9",
    "lineage_saxony": "#669c5e",
    "lineage_hanover": "#b85662",
    "lineage_wurttemberg": "#9c5e8a",
    "lineage_hesse": "#5c7ab8",
    "lineage_mecklenburg": "#b58b42",
    "lineage_sardinia": "#4f8fa6",
    "lineage_two_sicilies": "#c96f4a",
    "lineage_tuscany": "#8a9e48",
    "lineage_venice": "#b34452",
    "lineage_modena": "#7c8cb5",
    "lineage_parma": "#b59b5c",
    "lineage_iceland": "#4a79b5",
    "lineage_malta": "#c4565e",
    "lineage_cyprus": "#d49844",
    "lineage_montenegro": "#a84c5c",
    "lineage_kosovo": "#5b7eb5",
    # Asian & Middle Eastern historical states
    "lineage_kandy": "#a86b3e",
    "lineage_sikh": "#d48c35",
    "lineage_mysore": "#8f599c",
    "lineage_hyderabad": "#5c9487",
    "lineage_awadh": "#c47d54",
    "lineage_ahom": "#668f52",
    "lineage_bukhara": "#8c6d42",
    "lineage_cambodia": "#4d78a6",
    "lineage_bhutan": "#d47635",
    "lineage_nepal": "#b54858",
    "lineage_brunei": "#c4a83b",
    "lineage_oman": "#a85248",
    "lineage_uae": "#4f8a6e",
    "lineage_qatar": "#8a3f5c",
    "lineage_yemen": "#b5634a",
    "lineage_bahrain": "#c44b5e",
    "lineage_maldives": "#459e8a",
    "lineage_singapore": "#c95368",
    "lineage_malaysia": "#4e6db5",
    "lineage_sri_lanka": "#b8823c",
    "lineage_bangladesh": "#3c8559",
    "lineage_timor_leste": "#c45e3d",
    # African historical states
    "lineage_zanzibar": "#b55264",
    "lineage_buganda": "#9c7a3d",
    "lineage_bunyoro": "#7d629c",
    "lineage_ankole": "#588f6c",
    "lineage_rwanda": "#4a8cb8",
    "lineage_burundi": "#b5594c",
    "lineage_ashanti": "#c99b38",
    "lineage_mossi": "#a66342",
    "lineage_kong": "#648f48",
    "lineage_dahomey": "#9c4b5c",
    "lineage_oyo": "#b87440",
    "lineage_benin_kingdom": "#8f4e48",
    "lineage_kanem_bornu": "#5c7d9c",
    "lineage_toucouleur": "#6e8a42",
    "lineage_bamana": "#a87e4c",
    "lineage_futa_jallon": "#488c75",
    "lineage_futa_toro": "#8a689c",
    "lineage_wassoulou": "#b58548",
    "lineage_dendi": "#527c8f",
    "lineage_borgu": "#9c6d54",
    "lineage_bagirmi": "#688c5c",
    "lineage_wadai": "#a6544a",
    "lineage_darfur": "#b8824c",
    "lineage_funj": "#6c7c48",
    "lineage_aussa": "#9c5e42",
    "lineage_zulu": "#8c4a52",
    "lineage_lesotho": "#4c74a8",
    "lineage_eswatini": "#5e62a8",
    "lineage_transvaal": "#528c5c",
    "lineage_orange_free_state": "#d4853b",
    "lineage_rozvi": "#9c8244",
    "lineage_barotseland": "#745c9c",
    "lineage_lunda": "#4f8a82",
    "lineage_luba": "#b56c4e",
    "lineage_kuba": "#8c5c75",
    "lineage_yeke": "#689152",
    "lineage_kongo": "#a84a42",
    "lineage_liberia": "#4868a8",
    "lineage_somalia": "#5298c4",
    "lineage_somaliland": "#468f68",
    "lineage_agadez": "#b5924a",
    "lineage_seychelles": "#4ca892",
    "lineage_sao_tome": "#5ca652",
    "lineage_western_sahara": "#a6855c",
    # Caribbean, Americas & Pacific states
    "lineage_hawaii": "#c4546e",
    "lineage_antigua": "#c44f58",
    "lineage_dominica": "#468f56",
    "lineage_grenada": "#c99238",
    "lineage_st_kitts": "#4c945c",
    "lineage_st_lucia": "#52a2c9",
    "lineage_st_vincent": "#4e7db5",
    "lineage_bahamas": "#48a6b8",
    "lineage_barbados": "#4568a8",
    "lineage_belize": "#4c629c",
    "lineage_guyana": "#489958",
    "lineage_suriname": "#428552",
    "lineage_trinidad": "#b8444c",
    "lineage_samoa": "#4a6ca8",
    "lineage_tonga": "#b54248",
    "lineage_vanuatu": "#488f54",
    "lineage_kiribati": "#c45c44",
    "lineage_tuvalu": "#58a2c4",
    "lineage_nauru": "#45649c",
    "lineage_micronesia": "#5ca6d4",
    "lineage_marshall": "#486da8",
    "lineage_palau": "#4ca2c9",
    "lineage_fiji": "#5ca8c9",
    "lineage_png": "#b54842",
    "lineage_solomon": "#468c64",
    "lineage_venezuela": "#c9983c",
    "lineage_ecuador": "#d4b038",
    "lineage_bolivia": "#4c8f52",
    "lineage_uruguay": "#5c92c4",
    "lineage_guatemala": "#5298c2",
    "lineage_honduras": "#4882b8",
    "lineage_nicaragua": "#4a76b5",
    "lineage_el_salvador": "#466ca8",
    "lineage_costa_rica": "#4e68a6",
    "lineage_dominican_rep": "#4c6ea8",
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
    # --- Promoted Historical European States (1789-1871) ---
    ("Q1398212", "Valais Republic", "lineage_valais", "Valais Republic", None),
    ("Q23366230", "Republic of Geneva", "lineage_geneva", "Republic of Geneva", None),
    ("Q206696", "Helvetic Republic", "lineage_switzerland", "Helvetic Republic", None),
    ("Q435583", "Old Swiss Confederacy", "lineage_switzerland", "Old Swiss Confederacy", None),
    ("Q170072", "Dutch Republic", "lineage_netherlands", "Dutch Republic", None),
    ("Q188553", "Batavian Republic", "lineage_netherlands", "Batavian Republic", None),
    ("Q212278", "Kingdom of Holland", "lineage_netherlands", "Kingdom of Holland", None),
    ("Q15864", "United Kingdom of the Netherlands", "lineage_netherlands", "United Kingdom of the Netherlands", None),
    ("Q700283", "Austrian Netherlands", "lineage_austria_hungary", "Austrian Netherlands", None),
    ("Q215530", "Kingdom of Ireland", "lineage_ireland", "Kingdom of Ireland", None),
    ("Q161885", "Kingdom of Great Britain", "lineage_uk", "Kingdom of Great Britain", None),
    ("Q180393", "Kingdom of the Two Sicilies", "lineage_two_sicilies", "Kingdom of the Two Sicilies", None),
    ("Q165154", "Kingdom of Sardinia", "lineage_sardinia", "Kingdom of Sardinia", None),
    ("Q154849", "Grand Duchy of Tuscany", "lineage_tuscany", "Grand Duchy of Tuscany", None),
    ("Q4948", "Republic of Venice", "lineage_venice", "Republic of Venice", None),
    ("Q252580", "Duchy of Modena and Reggio", "lineage_modena", "Duchy of Modena and Reggio", None),
    ("Q165040", "Duchy of Parma", "lineage_parma", "Duchy of Parma", None),
    ("Q173065", "Kingdom of Naples", "lineage_two_sicilies", "Kingdom of Naples", None),
    ("Q154195", "Kingdom of Bavaria", "lineage_bavaria", "Kingdom of Bavaria", None),
    ("Q153015", "Kingdom of Saxony", "lineage_saxony", "Kingdom of Saxony", None),
    ("Q164079", "Kingdom of Hanover", "lineage_hanover", "Kingdom of Hanover", None),
    ("Q159631", "Kingdom of Württemberg", "lineage_wurttemberg", "Kingdom of Württemberg", None),
    ("Q20135", "Grand Duchy of Hesse", "lineage_hesse", "Grand Duchy of Hesse", None),
    ("Q158445", "Grand Duchy of Mecklenburg-Schwerin", "lineage_mecklenburg", "Grand Duchy of Mecklenburg-Schwerin", None),
    ("Q161215", "Grand Duchy of Mecklenburg-Strelitz", "lineage_mecklenburg", "Grand Duchy of Mecklenburg-Strelitz", None),
    ("Q22880", "Electorate of the Palatinate", "lineage_bavaria", "Electorate of the Palatinate", None),
    ("Q62651", "Denmark–Norway", "lineage_denmark", "Denmark–Norway", None),
    ("Q62589", "Sweden–Norway", "lineage_sweden", "Union between Sweden and Norway", None),
    ("Q236", "Montenegro", "lineage_montenegro", "Montenegro", None),
    ("Q233", "Malta", "lineage_malta", "Malta", None),
    ("Q229", "Cyprus", "lineage_cyprus", "Cyprus", None),
    ("Q189", "Iceland", "lineage_iceland", "Iceland", None),
    ("Q1246", "Kosovo", "lineage_kosovo", "Kosovo", None),
    # --- Promoted Asian & Middle Eastern Polities ---
    ("Q430309", "Đại Việt", "lineage_vietnam", "Đại Việt", None),
    ("Q6500483", "Nguyễn Dynasty", "lineage_vietnam", "Nguyễn dynasty", None),
    ("Q1530762", "Kingdom of Kandy", "lineage_kandy", "Kingdom of Kandy", None),
    ("Q83572", "Sikh Empire", "lineage_sikh", "Sikh Empire", None),
    ("Q266923", "Kingdom of Mysore", "lineage_mysore", "Kingdom of Mysore", None),
    ("Q1240096", "Hyderabad State", "lineage_hyderabad", "Hyderabad State", None),
    ("Q248705", "Awadh", "lineage_awadh", "Awadh", None),
    ("Q2308237", "Ahom Kingdom", "lineage_ahom", "Ahom kingdom", None),
    ("Q746558", "Emirate of Bukhara", "lineage_bukhara", "Emirate of Bukhara", None),
    ("Q424", "Cambodia", "lineage_cambodia", "Cambodia", None),
    ("Q917", "Bhutan", "lineage_bhutan", "Bhutan", None),
    ("Q837", "Nepal", "lineage_nepal", "Nepal", None),
    ("Q921", "Brunei", "lineage_brunei", "Brunei", None),
    ("Q842", "Oman", "lineage_oman", "Oman", None),
    ("Q878", "United Arab Emirates", "lineage_uae", "United Arab Emirates", None),
    ("Q846", "Qatar", "lineage_qatar", "Qatar", None),
    ("Q805", "Yemen", "lineage_yemen", "Yemen", None),
    ("Q398", "Bahrain", "lineage_bahrain", "Bahrain", None),
    ("Q826", "Maldives", "lineage_maldives", "Maldives", None),
    ("Q334", "Singapore", "lineage_singapore", "Singapore", None),
    ("Q833", "Malaysia", "lineage_malaysia", "Malaysia", None),
    ("Q854", "Sri Lanka", "lineage_sri_lanka", "Sri Lanka", None),
    ("Q902", "Bangladesh", "lineage_bangladesh", "Bangladesh", None),
    ("Q574", "Timor-Leste", "lineage_timor_leste", "Timor-Leste", None),
    # --- Promoted African Historical States ---
    ("Q157904", "Sultanate of Zanzibar", "lineage_zanzibar", "Sultanate of Zanzibar", None),
    ("Q473748", "Buganda", "lineage_buganda", "Buganda", None),
    ("Q889897", "Bunyoro", "lineage_bunyoro", "Bunyoro", None),
    ("Q538636", "Ankole", "lineage_ankole", "Ankole", None),
    ("Q1037", "Rwanda", "lineage_rwanda", "Rwanda", None),
    ("Q967", "Burundi", "lineage_burundi", "Burundi", None),
    ("Q722071", "Ashanti Empire", "lineage_ashanti", "Ashanti Empire", None),
    ("Q862522", "Mossi Kingdoms", "lineage_mossi", "Mossi Kingdoms", None),
    ("Q1587244", "Kong Empire", "lineage_kong", "Kong Empire", None),
    ("Q468814", "Kingdom of Dahomey", "lineage_dahomey", "Dahomey", None),
    ("Q849623", "Oyo Empire", "lineage_oyo", "Oyo Empire", None),
    ("Q171203", "Kingdom of Benin", "lineage_benin_kingdom", "Kingdom of Benin", None),
    ("Q1139762", "Kanem–Bornu Empire", "lineage_kanem_bornu", "Kanem–Bornu Empire", None),
    ("Q536476", "Toucouleur Empire", "lineage_toucouleur", "Toucouleur Empire", None),
    ("Q762084", "Bamana Empire", "lineage_bamana", "Bamana Empire", None),
    ("Q760741", "Imamate of Futa Jallon", "lineage_futa_jallon", "Imamate of Futa Jallon", None),
    ("Q861795", "Imamate of Futa Toro", "lineage_futa_toro", "Imamate of Futa Toro", None),
    ("Q568712", "Wassoulou Empire", "lineage_wassoulou", "Wassoulou Empire", None),
    ("Q761103", "Dendi Kingdom", "lineage_dendi", "Dendi Kingdom", None),
    ("Q893575", "Borgu", "lineage_borgu", "Borgu", None),
    ("Q1472873", "Sultanate of Bagirmi", "lineage_bagirmi", "Sultanate of Bagirmi", None),
    ("Q1132786", "Wadai Empire", "lineage_wadai", "Wadai Empire", None),
    ("Q1474791", "Sultanate of Darfur", "lineage_darfur", "Sultanate of Darfur", None),
    ("Q1475713", "Funj Sultanate", "lineage_funj", "Funj Sultanate", None),
    ("Q791787", "Sultanate of Aussa", "lineage_aussa", "Sultanate of Aussa", None),
    ("Q729768", "Zulu Kingdom", "lineage_zulu", "Zulu Kingdom", None),
    ("Q1013", "Lesotho", "lineage_lesotho", "Lesotho", None),
    ("Q1050", "Eswatini", "lineage_eswatini", "Eswatini", None),
    ("Q550374", "Transvaal", "lineage_transvaal", "South African Republic", None),
    ("Q218023", "Orange Free State", "lineage_orange_free_state", "Orange Free State", None),
    ("Q986822", "Rozvi Empire", "lineage_rozvi", "Rozvi Empire", None),
    ("Q808750", "Barotseland", "lineage_barotseland", "Barotseland", None),
    ("Q1796223", "Lunda Empire", "lineage_lunda", "Lunda Empire", None),
    ("Q1768252", "Luba Empire", "lineage_luba", "Luba Empire", None),
    ("Q209327", "Kuba Kingdom", "lineage_kuba", "Kuba Kingdom", None),
    ("Q3321385", "Yeke Kingdom", "lineage_yeke", "Yeke Kingdom", None),
    ("Q796583", "Kingdom of Kongo", "lineage_kongo", "Kingdom of Kongo", None),
    ("Q1014", "Liberia", "lineage_liberia", "Liberia", None),
    ("Q1045", "Somalia", "lineage_somalia", "Somalia", None),
    ("Q34754", "Somaliland", "lineage_somaliland", "Somaliland", None),
    ("Q1502813", "Sultanate of Agadez", "lineage_agadez", "Sultanate of Agadez", None),
    ("Q1042", "Seychelles", "lineage_seychelles", "Seychelles", None),
    ("Q1039", "São Tomé and Príncipe", "lineage_sao_tome", "São Tomé and Príncipe", None),
    ("Q6250", "Western Sahara", "lineage_western_sahara", "Western Sahara", None),
    # --- Promoted Caribbean, Americas & Pacific States / Microstates ---
    ("Q156418", "Kingdom of Hawaii", "lineage_hawaii", "Kingdom of Hawaii", None),
    ("Q781", "Antigua and Barbuda", "lineage_antigua", "Antigua and Barbuda", None),
    ("Q784", "Dominica", "lineage_dominica", "Dominica", None),
    ("Q769", "Grenada", "lineage_grenada", "Grenada", None),
    ("Q763", "Saint Kitts and Nevis", "lineage_st_kitts", "Saint Kitts and Nevis", None),
    ("Q760", "Saint Lucia", "lineage_st_lucia", "Saint Lucia", None),
    ("Q757", "Saint Vincent and the Grenadines", "lineage_st_vincent", "Saint Vincent and the Grenadines", None),
    ("Q778", "Bahamas", "lineage_bahamas", "The Bahamas", None),
    ("Q244", "Barbados", "lineage_barbados", "Barbados", None),
    ("Q242", "Belize", "lineage_belize", "Belize", None),
    ("Q734", "Guyana", "lineage_guyana", "Guyana", None),
    ("Q730", "Suriname", "lineage_suriname", "Suriname", None),
    ("Q754", "Trinidad and Tobago", "lineage_trinidad", "Trinidad and Tobago", None),
    ("Q683", "Samoa", "lineage_samoa", "Samoa", None),
    ("Q678", "Tonga", "lineage_tonga", "Tonga", None),
    ("Q686", "Vanuatu", "lineage_vanuatu", "Vanuatu", None),
    ("Q710", "Kiribati", "lineage_kiribati", "Kiribati", None),
    ("Q672", "Tuvalu", "lineage_tuvalu", "Tuvalu", None),
    ("Q697", "Nauru", "lineage_nauru", "Nauru", None),
    ("Q702", "Federated States of Micronesia", "lineage_micronesia", "Federated States of Micronesia", None),
    ("Q709", "Marshall Islands", "lineage_marshall", "Marshall Islands", None),
    ("Q695", "Palau", "lineage_palau", "Palau", None),
    ("Q712", "Fiji", "lineage_fiji", "Fiji", None),
    ("Q691", "Papua New Guinea", "lineage_png", "Papua New Guinea", None),
    ("Q685", "Solomon Islands", "lineage_solomon", "Solomon Islands", None),
    ("Q717", "Venezuela", "lineage_venezuela", "Venezuela", None),
    ("Q736", "Ecuador", "lineage_ecuador", "Ecuador", None),
    ("Q750", "Bolivia", "lineage_bolivia", "Bolivia", None),
    ("Q77", "Uruguay", "lineage_uruguay", "Uruguay", None),
    ("Q774", "Guatemala", "lineage_guatemala", "Guatemala", None),
    ("Q783", "Honduras", "lineage_honduras", "Honduras", None),
    ("Q811", "Nicaragua", "lineage_nicaragua", "Nicaragua", None),
    ("Q792", "El Salvador", "lineage_el_salvador", "El Salvador", None),
    ("Q800", "Costa Rica", "lineage_costa_rica", "Costa Rica", None),
    ("Q786", "Dominican Republic", "lineage_dominican_rep", "Dominican Republic", None),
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
    if gw_code == 380:
        return "Q62589" if iso_date < "1905-06-07" else "Q34"
    if gw_code == 563:
        return "Q550374"  # Transvaal (unified QID)
    if gw_code == 564:
        return "Q218023"  # Orange Free State (unified QID)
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
    # --- Late 19th & Early 20th Century Colonial, Dominion & Regime Milestones (1886 - 1917) ---
    # (All 1789-1885 events live in scripts/pre_1886_timeline.py, anchored seamlessly to 1886-01-01 CShapes 2.0)
    {
        "date": "1886-04-21",
        "kind": "colonization",
        "title": "French Protectorate of the Comoros",
        "wiki_title": "Comoros",
        "transfers": [({"isos": ["COM"]}, "Q142")],
    },
    {
        "date": "1887-12-16",
        "kind": "colonization",
        "title": "British Protectorate of the Maldives",
        "wiki_title": "Maldives",
        "transfers": [({"isos": ["MDV"]}, "Q8680")],
    },
    {
        "date": "1888-04-16",
        "kind": "colonization",
        "title": "German Annexation of Nauru",
        "wiki_title": "Nauru",
        "transfers": [({"isos": ["NRU"]}, "Q43287")],
    },
    {
        "date": "1888-09-17",
        "kind": "treaty",
        "title": "British Protectorate of Brunei",
        "wiki_title": "Protectorate Agreement of 1888",
        "transfers": [({"isos": ["BRN"]}, "Q8680")],
    },
    {
        "date": "1892-05-27",
        "kind": "colonization",
        "title": "British Protectorate of the Gilbert and Ellice Islands",
        "wiki_title": "Gilbert and Ellice Islands",
        "transfers": [({"isos": ["KIR", "TUV"]}, "Q8680")],
    },
    {
        "date": "1893-06-15",
        "kind": "colonization",
        "title": "British Solomon Islands Protectorate",
        "wiki_title": "British Solomon Islands",
        "transfers": [({"isos": ["SLB"]}, "Q8680")],
    },
    {
        "date": "1895-04-17",
        "kind": "treaty",
        "title": "Treaty of Shimonoseki (Japanese Rule in Taiwan)",
        "wiki_title": "Treaty of Shimonoseki",
        "transfers": [({"isos": ["TWN"]}, "Q188712")],
    },
    {
        "date": "1898-07-07",
        "kind": "annexation",
        "title": "Newlands Resolution (Annexation of Hawaii)",
        "wiki_title": "Newlands Resolution",
        "transfers": [({"iso_names": {"USA": {"Hawaii"}}}, "Q30")],
    },
    {
        "date": "1898-12-10",
        "kind": "treaty",
        "title": "Treaty of Paris (1898) — Spanish–American War",
        "wiki_title": "Treaty of Paris (1898)",
        "scope": "imperial",
        "transfers": [({"isos": ["PRI", "GUM", "PHL", "CUB"]}, "Q30")],
    },
    {
        "date": "1899-02-12",
        "kind": "treaty",
        "title": "German–Spanish Treaty (1899)",
        "wiki_title": "German–Spanish Treaty (1899)",
        "transfers": [({"isos": ["FSM", "MNP", "PLW"]}, "Q43287")],
    },
    {
        "date": "1899-12-02",
        "kind": "treaty",
        "title": "Tripartite Convention (Partition of Samoa)",
        "wiki_title": "Tripartite Convention",
        "transfers": [
            ({"isos": ["ASM"]}, "Q30"),
            ({"isos": ["WSM"]}, "Q43287"),
        ],
    },
    {
        "date": "1900-04-20",
        "kind": "colonization",
        "title": "British Protectorate of Niue",
        "wiki_title": "Niue",
        "transfers": [({"isos": ["NIU"]}, "Q8680")],
    },
    {
        "date": "1900-05-18",
        "kind": "treaty",
        "title": "Treaty of Friendship (British Protectorate of Tonga)",
        "wiki_title": "Tonga",
        "transfers": [({"isos": ["TON"]}, "Q8680")],
    },
    {
        "date": "1901-01-01",
        "kind": "independence",
        "title": "Federation of Australia",
        "wiki_title": "Federation of Australia",
        "transfers": [({"isos": ["AUS", "ATC", "CSI", "HMD", "IOA", "NFK"]}, "Q408")],
    },
    {
        "date": "1903-02-23",
        "kind": "treaty",
        "title": "Cuban–American Treaty of Relations (Guantanamo Bay)",
        "wiki_title": "Guantanamo Bay Naval Base",
        "transfers": [({"isos": ["USG"]}, "Q30")],
    },
    {
        "date": "1905-06-07",
        "kind": "dissolution",
        "title": "Dissolution of the Union between Norway and Sweden",
        "wiki_title": "Dissolution of the union between Norway and Sweden",
        "transfers": [
            ({"isos": ["SWE"]}, "Q34"),
            ({"isos": ["NOR"]}, "Q20"),
        ],
    },
    {
        "date": "1906-10-20",
        "kind": "treaty",
        "title": "Anglo-French Condominium of the New Hebrides",
        "wiki_title": "New Hebrides",
        "transfers": [({"isos": ["VUT"]}, "Q8680")],
    },
    {
        "date": "1907-09-26",
        "kind": "independence",
        "title": "Dominion of New Zealand",
        "wiki_title": "Dominion of New Zealand",
        "transfers": [({"isos": ["NZL", "COK", "NIU"]}, "Q664")],
    },
    {
        "date": "1912-02-12",
        "kind": "regime_change",
        "title": "Abdication of the Xuantong Emperor (Republic of China)",
        "wiki_title": "Xinhai Revolution",
        "transfers": [({"from_polity": "Q8733"}, "Q13426199")],
    },
    {
        "date": "1914-08-29",
        "kind": "occupation",
        "title": "Occupation of German Samoa (WWI)",
        "wiki_title": "Occupation of German Samoa",
        "transfers": [({"isos": ["WSM"]}, "Q664")],
    },
    {
        "date": "1914-10-14",
        "kind": "occupation",
        "title": "Japanese Occupation of German Micronesia (WWI)",
        "wiki_title": "South Seas Mandate",
        "transfers": [({"isos": ["FSM", "MHL", "MNP", "PLW"]}, "Q188712")],
    },
    {
        "date": "1914-11-06",
        "kind": "occupation",
        "title": "Australian Capture of German Nauru (WWI)",
        "wiki_title": "History of Nauru",
        "transfers": [({"isos": ["NRU"]}, "Q408")],
    },
    {
        "date": "1917-03-31",
        "kind": "treaty",
        "title": "Treaty of the Danish West Indies (US Virgin Islands)",
        "wiki_title": "Treaty of the Danish West Indies",
        "transfers": [({"isos": ["VIR"]}, "Q30")],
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
        "scope": "imperial",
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
            ({"isos": ["CZE", "SVK"], "iso_names": {"UKR": {"Transcarpathia"}}}, "Q33946"),
            ({"isos": ["HRV", "SVN", "BIH", "SRB", "MNE", "MKD"]}, "Q36704"),
        ],
    },
    {
        "date": "1918-11-11",
        "kind": "treaty",
        "title": "Armistice of 11 November 1918",
        "wiki_title": "Armistice of 11 November 1918",
        "scope": "global",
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
        "transfers": [
            (
                {
                    "isos": ["BEL", "LUX"],
                    "iso_names": {
                        "NLD": {
                            "Drenthe", "Flevoland", "Friesland", "Gelderland",
                            "Groningen", "Limburg", "Noord-Brabant", "Noord-Holland",
                            "Overijssel", "Utrecht", "Zeeland", "Zuid-Holland",
                        }
                    },
                },
                "Q7318",
            )
        ],
    },
    {
        "date": "1940-06-15",
        "kind": "occupation",
        "title": "Soviet Occupation of the Baltic States",
        "wiki_title": "Soviet occupation of the Baltic states (1940)",
        "transfers": [({"isos": ["EST", "LVA", "LTU"]}, "Q15180")],
    },
    {
        "date": "1940-06-28",
        "kind": "occupation",
        "title": "Soviet Occupation of Bessarabia and Northern Bukovina",
        "wiki_title": "Soviet occupation of Bessarabia and Northern Bukovina",
        "transfers": [({"isos": ["MDA"]}, "Q15180")],
    },
    {
        "date": "1940-06-22",
        "kind": "occupation",
        "title": "Armistice of 22 June 1940 (Occupied & Vichy France)",
        "wiki_title": "Armistice of 22 June 1940",
        "scope": "imperial",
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
        "title": "Fall of Corregidor (Japanese Occupation of the Philippines)",
        "wiki_title": "Japanese occupation of the Philippines",
        "transfers": [({"isos": ["PHL"]}, "Q188712")],
    },
    {
        "date": "1942-05-20",
        "kind": "occupation",
        "title": "Japanese Conquest of Burma",
        "wiki_title": "Japanese conquest of Burma",
        "transfers": [({"isos": ["MMR"]}, "Q188712")],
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
        "date": "1943-11-22",
        "kind": "independence",
        "title": "Independence of Lebanon",
        "wiki_title": "Lebanon",
        "transfers": [({"isos": ["LBN"]}, "Q822")],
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
        "scope": "imperial",
        "transfers": [
            ({"from_polity": "Q152582"}, "Q142"),
            ({"isos": ["FRA"]}, "Q142"),
        ],
    },
    {
        "date": "1944-09-03",
        "kind": "liberation",
        "title": "Liberation of Brussels",
        "wiki_title": "Liberation of Belgium",
        "transfers": [({"isos": ["BEL"]}, "Q31")],
    },
    {
        "date": "1944-09-03",
        "kind": "liberation",
        "title": "Liberation of Monaco",
        "wiki_title": "History of Monaco",
        "transfers": [({"isos": ["MCO"]}, "Q235")],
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
            (
                {
                    "iso_names": {
                        "NLD": {
                            "Drenthe", "Flevoland", "Friesland", "Gelderland",
                            "Groningen", "Limburg", "Noord-Brabant", "Noord-Holland",
                            "Overijssel", "Utrecht", "Zeeland", "Zuid-Holland",
                        }
                    }
                },
                "Q55",
            ),
            ({"isos": ["DNK"]}, "Q35"),
            ({"isos": ["NOR"]}, "Q20"),
            ({"isos": ["AUT"]}, "Q40"),
            ({"isos": ["CZE", "SVK"]}, "Q33946"),
            ({"isos": ["DEU"]}, "Q713750"),
            ({"iso_names": {"DEU": EAST_GERMANY_STATES}, "slugs": ["deu_berlin_east"]}, "Q16957"),
        ],
    },
    {
        "date": "1945-06-29",
        "kind": "treaty",
        "title": "Soviet–Czechoslovak Treaty on Carpathian Ruthenia",
        "wiki_title": "Carpathian Ruthenia",
        "transfers": [({"iso_names": {"UKR": {"Transcarpathia"}}}, "Q15180")],
    },
    {
        "date": "1945-08-15",
        "kind": "treaty",
        "title": "Surrender of Japan",
        "wiki_title": "Surrender of Japan",
        "scope": "imperial",
        "transfers": [
            ({"from_polity": "Q188712"}, "Q17"),
            ({"iso_names": {"CHN": EAST_CHINA_JAPAN_1937_PROVINCES | MANCHURIA_CHN_PROVINCES}}, "Q13426199"),
            ({"isos": ["TWN"]}, "Q13426199"),
            ({"isos": ["HKG", "SGP", "MYS", "BRN", "MMR"]}, "Q8680"),
            ({"isos": ["IDN"]}, "Q55"),
            ({"isos": ["TLS"]}, "Q45"),
            ({"isos": ["PHL", "FSM", "MHL", "MNP", "PLW"]}, "Q30"),
            ({"isos": ["PRK"]}, "Q423"),
            ({"isos": ["KOR"]}, "Q884"),
            ({"isos": ["VNM", "LAO", "KHM"]}, "Q142"),
        ],
    },

    # --- Cold War, Decolonization & Modern Exact Dates (1946 - 2025) ---
    {
        "date": "1946-04-17",
        "kind": "independence",
        "title": "Evacuation Day (Independence of Syria)",
        "wiki_title": "Evacuation Day (Syria)",
        "transfers": [({"isos": ["SYR"]}, "Q858")],
    },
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
            ({"isos": ["IND", "BTN"]}, "Q668"),
            ({"isos": ["PAK", "BGD"]}, "Q843"),
        ],
    },
    {
        "date": "1948-05-14",
        "kind": "independence",
        "title": "Israeli Declaration of Independence",
        "wiki_title": "Israeli Declaration of Independence",
        "transfers": [
            ({"isos": ["ISR"]}, "Q801"),
            ({"iso_names": {"PSX": {"Gaza Strip"}}}, "Q79"),
            ({"iso_names": {"PSX": {"West Bank"}}}, "Q810"),
        ],
    },
    {
        "date": "1949-10-01",
        "kind": "regime_change",
        "title": "Proclamation of the People's Republic of China",
        "wiki_title": "Proclamation of the People's Republic of China",
        "transfers": [
            ({"from_polity": "Q13426199"}, "Q148"),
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
        "title": "Modern United Kingdom (Wind of Change)",
        "wiki_title": "Wind of Change (speech)",
        "scope": "imperial",
        "transfers": [({"from_polity": "Q8680"}, "Q145")],
    },
    {
        "date": "1960-01-01",
        "kind": "independence",
        "title": "Independence of Cameroon",
        "wiki_title": "History of Cameroon",
        "transfers": [
            ({"iso_names": {"CMR": {"Adamaoua", "Centre", "Est", "Extrême-Nord", "Littoral", "Nord", "Ouest", "Sud"}}}, "Q1009"),
        ],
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
        "date": "1962-01-01",
        "kind": "independence",
        "title": "Independence of Samoa",
        "wiki_title": "Samoa",
        "transfers": [({"isos": ["WSM"]}, "Q683")],
    },
    {
        "date": "1962-07-05",
        "kind": "independence",
        "title": "Évian Accords (Algerian Independence)",
        "wiki_title": "Évian Accords",
        "transfers": [({"isos": ["DZA"]}, "Q262")],
    },
    {
        "date": "1965-07-26",
        "kind": "independence",
        "title": "Independence of the Maldives",
        "wiki_title": "Maldives",
        "transfers": [({"isos": ["MDV"]}, "Q826")],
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
        "date": "1968-01-31",
        "kind": "independence",
        "title": "Independence of Nauru",
        "wiki_title": "Nauru",
        "transfers": [({"isos": ["NRU"]}, "Q697")],
    },
    {
        "date": "1970-06-04",
        "kind": "independence",
        "title": "Independence of Tonga",
        "wiki_title": "Tonga",
        "transfers": [({"isos": ["TON"]}, "Q678")],
    },
    {
        "date": "1974-02-07",
        "kind": "independence",
        "title": "Independence of Grenada",
        "wiki_title": "Grenada",
        "transfers": [({"isos": ["GRD"]}, "Q769")],
    },
    {
        "date": "1975-07-12",
        "kind": "independence",
        "title": "Independence of São Tomé and Príncipe",
        "wiki_title": "São Tomé and Príncipe",
        "transfers": [({"isos": ["STP"]}, "Q1039")],
    },
    {
        "date": "1976-06-29",
        "kind": "independence",
        "title": "Independence of Seychelles",
        "wiki_title": "Seychelles",
        "transfers": [({"isos": ["SYC"]}, "Q1042")],
    },
    {
        "date": "1978-10-01",
        "kind": "independence",
        "title": "Independence of Tuvalu",
        "wiki_title": "Tuvalu",
        "transfers": [({"isos": ["TUV"]}, "Q672")],
    },
    {
        "date": "1978-11-03",
        "kind": "independence",
        "title": "Independence of Dominica",
        "wiki_title": "Dominica",
        "transfers": [({"isos": ["DMA"]}, "Q784")],
    },
    {
        "date": "1979-02-22",
        "kind": "independence",
        "title": "Independence of Saint Lucia",
        "wiki_title": "Saint Lucia",
        "transfers": [({"isos": ["LCA"]}, "Q760")],
    },
    {
        "date": "1979-07-12",
        "kind": "independence",
        "title": "Independence of Kiribati",
        "wiki_title": "Kiribati",
        "transfers": [({"isos": ["KIR"]}, "Q710")],
    },
    {
        "date": "1979-10-27",
        "kind": "independence",
        "title": "Independence of Saint Vincent and the Grenadines",
        "wiki_title": "Saint Vincent and the Grenadines",
        "transfers": [({"isos": ["VCT"]}, "Q757")],
    },
    {
        "date": "1980-07-30",
        "kind": "independence",
        "title": "Independence of Vanuatu",
        "wiki_title": "Vanuatu",
        "transfers": [({"isos": ["VUT"]}, "Q686")],
    },
    {
        "date": "1981-11-01",
        "kind": "independence",
        "title": "Independence of Antigua and Barbuda",
        "wiki_title": "Antigua and Barbuda",
        "transfers": [({"isos": ["ATG"]}, "Q781")],
    },
    {
        "date": "1982-04-25",
        "kind": "treaty",
        "title": "Egypt–Israel Peace Treaty (Sinai Withdrawal)",
        "wiki_title": "Egypt–Israel peace treaty",
        "transfers": [({"iso_names": {"EGY": {"Shamal Sina'", "Janub Sina'"}}}, "Q79")],
    },
    {
        "date": "1983-09-19",
        "kind": "independence",
        "title": "Independence of Saint Kitts and Nevis",
        "wiki_title": "Saint Kitts and Nevis",
        "transfers": [({"isos": ["KNA"]}, "Q763")],
    },
    {
        "date": "1986-10-21",
        "kind": "independence",
        "title": "Compact of Free Association (Marshall Islands)",
        "wiki_title": "Marshall Islands",
        "transfers": [({"isos": ["MHL"]}, "Q709")],
    },
    {
        "date": "1986-11-03",
        "kind": "independence",
        "title": "Compact of Free Association (Federated States of Micronesia)",
        "wiki_title": "Federated States of Micronesia",
        "transfers": [({"isos": ["FSM"]}, "Q702")],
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
        "scope": "imperial",
        "transfers": [
            ({"from_polity": "Q15180"}, "Q159"),
            ({"isos": ["UKR"]}, "Q212"),
            ({"iso_names": {"RUS": {"Crimea", "Sevastopol"}}}, "Q212"),
            ({"isos": ["BLR"]}, "Q184"),
            ({"isos": ["EST"]}, "Q191"),
            ({"isos": ["LVA"]}, "Q211"),
            ({"isos": ["LTU"]}, "Q37"),
            ({"isos": ["AZE"]}, "Q227"),
            ({"isos": ["ARM"]}, "Q399"),
            ({"isos": ["KAZ", "KAB"]}, "Q232"),
            ({"isos": ["TKM"]}, "Q874"),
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
        "date": "1994-10-01",
        "kind": "independence",
        "title": "Independence of Palau",
        "wiki_title": "Palau",
        "transfers": [({"isos": ["PLW"]}, "Q695")],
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

    # --- Switzerland & Valais Republic (User-cited Historical Accuracy check!) ---
    ("Sion", "1789-06-01", "Q1398212", "https://en.wikipedia.org/wiki/Valais_Republic", "Sion in Republic of the Seven Zenden (Valais) in 1789"),
    ("Sion", "1800-06-01", "Q206696", "https://en.wikipedia.org/wiki/Helvetic_Republic", "Sion in Helvetic Republic in 1800"),
    ("Sion", "1804-06-01", "Q1398212", "https://en.wikipedia.org/wiki/Valais_Republic", "Sion in independent Valais Republic in 1804"),
    ("Sion", "1812-06-01", "Q71084", "https://en.wikipedia.org/wiki/Valais_Republic", "Sion annexed by First French Empire (Simplon) in 1812"),
    ("Sion", "1816-06-01", "Q39", "https://en.wikipedia.org/wiki/Valais", "Sion in Switzerland after Congress of Vienna"),
    ("Sion", "2025-01-01", "Q39", "https://en.wikipedia.org/wiki/Valais", "Sion in Switzerland in 2025"),
    ("Geneva", "1789-06-01", "Q23366230", "https://en.wikipedia.org/wiki/Republic_of_Geneva", "Geneva independent republic in 1789"),
    ("Geneva", "1800-06-01", "Q58296", "https://en.wikipedia.org/wiki/Republic_of_Geneva", "Geneva annexed by First French Republic in 1800"),
    ("Geneva", "1810-06-01", "Q71084", "https://en.wikipedia.org/wiki/First_French_Empire", "Geneva in First French Empire in 1810"),
    ("Geneva", "1816-06-01", "Q39", "https://en.wikipedia.org/wiki/Geneva", "Geneva in Switzerland after Congress of Vienna"),
    ("Bern", "1789-06-01", "Q435583", "https://en.wikipedia.org/wiki/Old_Swiss_Confederacy", "Bern in Old Swiss Confederacy in 1789"),
    ("Bern", "1800-06-01", "Q206696", "https://en.wikipedia.org/wiki/Helvetic_Republic", "Bern in Helvetic Republic in 1800"),
    ("Bern", "1804-06-01", "Q39", "https://en.wikipedia.org/wiki/Act_of_Mediation", "Bern in restored Swiss Confederation in 1804"),
    ("Bern", "2025-01-01", "Q39", "https://en.wikipedia.org/wiki/Switzerland", "Bern in Switzerland in 2025"),

    # --- Low Countries: Netherlands, Belgium, Limburg, Luxembourg (User-cited check!) ---
    ("Amsterdam", "1789-06-01", "Q170072", "https://en.wikipedia.org/wiki/Dutch_Republic", "Amsterdam in Dutch Republic in 1789"),
    ("Amsterdam", "1800-06-01", "Q188553", "https://en.wikipedia.org/wiki/Batavian_Republic", "Amsterdam in Batavian Republic in 1800"),
    ("Amsterdam", "1808-06-01", "Q212278", "https://en.wikipedia.org/wiki/Kingdom_of_Holland", "Amsterdam in Kingdom of Holland in 1808"),
    ("Amsterdam", "1812-06-01", "Q71084", "https://en.wikipedia.org/wiki/First_French_Empire", "Amsterdam annexed by First French Empire in 1812"),
    ("Amsterdam", "1816-06-01", "Q15864", "https://en.wikipedia.org/wiki/United_Kingdom_of_the_Netherlands", "Amsterdam in United Kingdom of the Netherlands (NOT British Empire!) in 1816"),
    ("Amsterdam", "1835-06-01", "Q55", "https://en.wikipedia.org/wiki/Netherlands", "Amsterdam in Netherlands after Belgian Revolution"),
    ("Amsterdam", "1950-06-01", "Q55", "https://en.wikipedia.org/wiki/Netherlands", "Amsterdam in Netherlands in 1950"),
    ("Amsterdam", "2025-01-01", "Q55", "https://en.wikipedia.org/wiki/Netherlands", "Amsterdam in Netherlands in 2025"),
    ("Maastricht", "1789-06-01", "Q170072", "https://en.wikipedia.org/wiki/Maastricht", "Maastricht in Dutch Republic in 1789"),
    ("Maastricht", "1800-06-01", "Q58296", "https://en.wikipedia.org/wiki/French_First_Republic", "Maastricht annexed by First French Republic in 1800"),
    ("Maastricht", "1816-06-01", "Q15864", "https://en.wikipedia.org/wiki/United_Kingdom_of_the_Netherlands", "Maastricht in United Kingdom of the Netherlands in 1816"),
    ("Maastricht", "1835-06-01", "Q55", "https://en.wikipedia.org/wiki/Limburg_(Netherlands)", "Maastricht in Netherlands in 1835"),
    ("Brussels", "1789-06-01", "Q700283", "https://en.wikipedia.org/wiki/Austrian_Netherlands", "Brussels in Austrian Netherlands in 1789"),
    ("Brussels", "1800-06-01", "Q58296", "https://en.wikipedia.org/wiki/French_First_Republic", "Brussels annexed by First French Republic in 1800"),
    ("Brussels", "1810-06-01", "Q71084", "https://en.wikipedia.org/wiki/First_French_Empire", "Brussels in First French Empire in 1810"),
    ("Brussels", "1816-06-01", "Q15864", "https://en.wikipedia.org/wiki/United_Kingdom_of_the_Netherlands", "Brussels in United Kingdom of the Netherlands in 1816"),
    ("Brussels", "1835-06-01", "Q31", "https://en.wikipedia.org/wiki/Belgian_Revolution", "Brussels capital of independent Belgium in 1835"),
    ("Brussels", "2025-01-01", "Q31", "https://en.wikipedia.org/wiki/Belgium", "Brussels in Belgium in 2025"),
    ("Antwerp", "1789-06-01", "Q700283", "https://en.wikipedia.org/wiki/Austrian_Netherlands", "Antwerp in Austrian Netherlands in 1789"),
    ("Antwerp", "1816-06-01", "Q15864", "https://en.wikipedia.org/wiki/United_Kingdom_of_the_Netherlands", "Antwerp in United Kingdom of the Netherlands in 1816"),
    ("Antwerp", "1835-06-01", "Q31", "https://en.wikipedia.org/wiki/Belgium", "Antwerp in Belgium in 1835"),
    ("Luxembourg", "1789-06-01", "Q700283", "https://en.wikipedia.org/wiki/Austrian_Netherlands", "Luxembourg in Austrian Netherlands in 1789"),
    ("Luxembourg", "1816-06-01", "Q15864", "https://en.wikipedia.org/wiki/United_Kingdom_of_the_Netherlands", "Luxembourg in United Kingdom of the Netherlands in 1816"),
    ("Luxembourg", "1845-06-01", "Q32", "https://en.wikipedia.org/wiki/Treaty_of_London_(1839)", "Luxembourg independent after Treaty of London 1839"),

    # --- French Guadeloupe & Overseas Territories (User-cited check!) ---
    ("Pointe-à-Pitre", "1789-06-01", "Q70972", "https://en.wikipedia.org/wiki/Guadeloupe", "Guadeloupe in Kingdom of France in 1789"),
    ("Pointe-à-Pitre", "1900-06-01", "Q142", "https://en.wikipedia.org/wiki/Guadeloupe", "Guadeloupe in France in 1900"),
    ("Pointe-à-Pitre", "2025-01-01", "Q142", "https://en.wikipedia.org/wiki/Guadeloupe", "Guadeloupe in France in 2025"),
    ("Fort-de-France", "2025-01-01", "Q142", "https://en.wikipedia.org/wiki/Martinique", "Martinique in France in 2025"),
    ("Cayenne", "2025-01-01", "Q142", "https://en.wikipedia.org/wiki/French_Guiana", "French Guiana in France in 2025"),
    ("Nouméa", "2025-01-01", "Q142", "https://en.wikipedia.org/wiki/New_Caledonia", "New Caledonia in France in 2025"),
    ("Papeete", "2025-01-01", "Q142", "https://en.wikipedia.org/wiki/French_Polynesia", "French Polynesia in France in 2025"),

    # --- Lebanon & Syria (User-cited Beirut bug check!) ---
    ("Beirut", "1914-06-01", "Q12560", "https://en.wikipedia.org/wiki/Beirut", "Beirut in Ottoman Empire in 1914"),
    ("Beirut", "1925-06-01", "Q142", "https://en.wikipedia.org/wiki/Greater_Lebanon", "Beirut under French Mandate in 1925"),
    ("Beirut", "1941-01-15", "Q69808", "https://en.wikipedia.org/wiki/Syria%E2%80%93Lebanon_campaign", "Beirut under Vichy France in early 1941"),
    ("Beirut", "1941-09-01", "Q152582", "https://en.wikipedia.org/wiki/Syria%E2%80%93Lebanon_campaign", "Beirut under Free France after Jul 1941"),
    ("Beirut", "1944-01-15", "Q822", "https://en.wikipedia.org/wiki/Lebanon", "Beirut capital of independent Lebanon after 22 Nov 1943"),
    ("Beirut", "1945-06-01", "Q822", "https://en.wikipedia.org/wiki/Lebanon", "Beirut remains independent Lebanon after Liberation of Paris"),
    ("Beirut", "2025-01-01", "Q822", "https://en.wikipedia.org/wiki/Lebanon", "Beirut in Lebanon in 2025 (NEVER France!)"),
    ("Damascus", "1914-06-01", "Q12560", "https://en.wikipedia.org/wiki/Damascus", "Damascus in Ottoman Empire in 1914"),
    ("Damascus", "1941-09-01", "Q152582", "https://en.wikipedia.org/wiki/Syria%E2%80%93Lebanon_campaign", "Damascus under Free France after Jul 1941"),
    ("Damascus", "1947-06-01", "Q858", "https://en.wikipedia.org/wiki/Evacuation_Day_(Syria)", "Damascus capital of independent Syria after Apr 1946"),
    ("Damascus", "2025-01-01", "Q858", "https://en.wikipedia.org/wiki/Syria", "Damascus in Syria in 2025"),

    # --- British Isles, Italy, Germany, Nordic 1789-1871 ---
    ("London", "1789-06-01", "Q161885", "https://en.wikipedia.org/wiki/Kingdom_of_Great_Britain", "London in Kingdom of Great Britain in 1789"),
    ("London", "1810-06-01", "Q8680", "https://en.wikipedia.org/wiki/Acts_of_Union_1800", "London in British Empire / UK after 1801"),
    ("London", "2025-01-01", "Q145", "https://en.wikipedia.org/wiki/United_Kingdom", "London in United Kingdom in 2025"),
    ("Dublin", "1789-06-01", "Q215530", "https://en.wikipedia.org/wiki/Kingdom_of_Ireland", "Dublin in Kingdom of Ireland in 1789"),
    ("Dublin", "1810-06-01", "Q8680", "https://en.wikipedia.org/wiki/Acts_of_Union_1800", "Dublin in UK after Act of Union 1801"),
    ("Dublin", "1935-06-01", "Q27", "https://en.wikipedia.org/wiki/Irish_Free_State", "Dublin in independent Ireland in 1935"),
    ("Dublin", "2025-01-01", "Q27", "https://en.wikipedia.org/wiki/Republic_of_Ireland", "Dublin in Ireland in 2025"),
    ("Munich", "1816-06-01", "Q154195", "https://en.wikipedia.org/wiki/Kingdom_of_Bavaria", "Munich in Kingdom of Bavaria in 1816"),
    ("Munich", "1875-06-01", "Q43287", "https://en.wikipedia.org/wiki/Unification_of_Germany", "Munich in German Empire after 1871"),
    ("Naples", "1816-06-01", "Q180393", "https://en.wikipedia.org/wiki/Kingdom_of_the_Two_Sicilies", "Naples in Kingdom of the Two Sicilies in 1816"),
    ("Naples", "1865-06-01", "Q172579", "https://en.wikipedia.org/wiki/Unification_of_Italy", "Naples in Kingdom of Italy after 1861"),
    ("Naples", "2025-01-01", "Q38", "https://en.wikipedia.org/wiki/Italy", "Naples in Italy in 2025"),
    ("Rome", "1816-06-01", "Q170174", "https://en.wikipedia.org/wiki/Papal_States", "Rome in Papal States in 1816"),
    ("Rome", "1900-06-01", "Q172579", "https://en.wikipedia.org/wiki/Kingdom_of_Italy", "Rome capital of Kingdom of Italy in 1900"),
    ("Rome", "2025-01-01", "Q38", "https://en.wikipedia.org/wiki/Italy", "Rome in Italy in 2025"),
    ("Stockholm", "1820-06-01", "Q62589", "https://en.wikipedia.org/wiki/Union_between_Sweden_and_Norway", "Stockholm in Sweden–Norway in 1820"),
    ("Stockholm", "2025-01-01", "Q34", "https://en.wikipedia.org/wiki/Sweden", "Stockholm in Sweden in 2025"),
    ("Oslo", "1800-06-01", "Q62651", "https://en.wikipedia.org/wiki/Denmark%E2%80%93Norway", "Christiania in Denmark–Norway in 1800"),
    ("Oslo", "1820-06-01", "Q62589", "https://en.wikipedia.org/wiki/Union_between_Sweden_and_Norway", "Christiania in Sweden–Norway in 1820"),
    ("Oslo", "2025-01-01", "Q20", "https://en.wikipedia.org/wiki/Norway", "Oslo in Norway in 2025"),

    # --- Global Sovereign Microstates & Modern 2025 Ground Truth ---
    ("Roseau", "1950-06-01", "Q8680", "https://en.wikipedia.org/wiki/Dominica", "Dominica British colony in 1950"),
    ("Roseau", "1985-06-01", "Q784", "https://en.wikipedia.org/wiki/Dominica", "Roseau capital of independent Dominica after 1978"),
    ("Roseau", "2025-01-01", "Q784", "https://en.wikipedia.org/wiki/Dominica", "Roseau in Dominica in 2025"),
    ("Saint George's", "1980-06-01", "Q769", "https://en.wikipedia.org/wiki/Grenada", "St George's in independent Grenada after 1974"),
    ("Saint John's", "1985-06-01", "Q781", "https://en.wikipedia.org/wiki/Antigua_and_Barbuda", "St John's in independent Antigua and Barbuda after 1981"),
    ("Basseterre", "1985-06-01", "Q763", "https://en.wikipedia.org/wiki/Saint_Kitts_and_Nevis", "Basseterre in Saint Kitts and Nevis after 1983"),
    ("Castries", "1985-06-01", "Q760", "https://en.wikipedia.org/wiki/Saint_Lucia", "Castries in independent Saint Lucia after 1979"),
    ("Kingstown", "1985-06-01", "Q757", "https://en.wikipedia.org/wiki/Saint_Vincent_and_the_Grenadines", "Kingstown in Saint Vincent and the Grenadines after 1979"),
    ("Oranjestad", "2025-01-01", "Q55", "https://en.wikipedia.org/wiki/Aruba", "Aruba part of Kingdom of the Netherlands in 2025 (NOT Venezuela!)"),
    ("Malé", "1970-06-01", "Q826", "https://en.wikipedia.org/wiki/Maldives", "Malé capital of independent Maldives after 1965"),
    ("Malé", "2025-01-01", "Q826", "https://en.wikipedia.org/wiki/Maldives", "Malé in Maldives in 2025"),
    ("Victoria", "1980-06-01", "Q1042", "https://en.wikipedia.org/wiki/Seychelles", "Victoria capital of independent Seychelles after 1976"),
    ("São Tomé", "1980-06-01", "Q1039", "https://en.wikipedia.org/wiki/S%C3%A3o_Tom%C3%A9_and_Pr%C3%ADncipe", "São Tomé independent after 1975"),
    ("Apia", "1965-06-01", "Q683", "https://en.wikipedia.org/wiki/Samoa", "Apia capital of independent Samoa after 1962"),
    ("Nuku'alofa", "1975-06-01", "Q678", "https://en.wikipedia.org/wiki/Tonga", "Nuku'alofa capital of Tonga in 1975"),
    ("Port Vila", "1985-06-01", "Q686", "https://en.wikipedia.org/wiki/Vanuatu", "Port Vila capital of independent Vanuatu after 1980"),
    ("Tarawa", "1985-06-01", "Q710", "https://en.wikipedia.org/wiki/Kiribati", "Tarawa capital of independent Kiribati after 1979"),
    ("Funafuti", "1985-06-01", "Q672", "https://en.wikipedia.org/wiki/Tuvalu", "Funafuti capital of independent Tuvalu after 1978"),
    ("Yaren", "1975-06-01", "Q697", "https://en.wikipedia.org/wiki/Nauru", "Yaren in independent Nauru after 1968"),
    ("Palikir", "1990-06-01", "Q702", "https://en.wikipedia.org/wiki/Federated_States_of_Micronesia", "Palikir in Micronesia after 1986"),
    ("Majuro", "1990-06-01", "Q709", "https://en.wikipedia.org/wiki/Marshall_Islands", "Majuro in Marshall Islands after 1986"),
    ("Melekeok", "2000-06-01", "Q695", "https://en.wikipedia.org/wiki/Palau", "Palau independent after 1994"),
    ("Taipei", "1880-06-01", "Q8733", "https://en.wikipedia.org/wiki/Taiwan_under_Qing_rule", "Taipei in Qing Dynasty in 1880"),
    ("Taipei", "1910-06-01", "Q188712", "https://en.wikipedia.org/wiki/Treaty_of_Shimonoseki", "Taipei under Empire of Japan after 1895"),
    ("Taipei", "1960-06-01", "Q865", "https://en.wikipedia.org/wiki/Taiwan", "Taipei in Taiwan in 1960"),
    ("Taipei", "2025-01-01", "Q865", "https://en.wikipedia.org/wiki/Taiwan", "Taipei in Taiwan in 2025"),
    ("San Juan", "1880-06-01", "Q29", "https://en.wikipedia.org/wiki/Puerto_Rico", "San Juan under Spain before 1898"),
    ("San Juan", "1920-06-01", "Q30", "https://en.wikipedia.org/wiki/Treaty_of_Paris_(1898)", "San Juan under United States after 1898"),
    ("Hanoi", "1789-06-01", "Q430309", "https://en.wikipedia.org/wiki/%C4%90%E1%BA%A1i_Vi%E1%BB%87t", "Hanoi in Đại Việt in 1789"),
    ("Hanoi", "1935-06-01", "Q142", "https://en.wikipedia.org/wiki/French_Indochina", "Hanoi in French Indochina in 1935"),
    ("Hanoi", "2025-01-01", "Q881", "https://en.wikipedia.org/wiki/Vietnam", "Hanoi in Vietnam in 2025"),
    ("Kathmandu", "1800-06-01", "Q837", "https://en.wikipedia.org/wiki/Kingdom_of_Nepal", "Kathmandu in Nepal in 1800"),
    ("Kathmandu", "2025-01-01", "Q837", "https://en.wikipedia.org/wiki/Nepal", "Kathmandu in Nepal in 2025"),
    ("Thimphu", "1800-06-01", "Q917", "https://en.wikipedia.org/wiki/Bhutan", "Thimphu in Bhutan in 1800"),
    ("Thimphu", "2025-01-01", "Q917", "https://en.wikipedia.org/wiki/Bhutan", "Thimphu in Bhutan in 2025"),
    ("Kampala", "1800-06-01", "Q473748", "https://en.wikipedia.org/wiki/Buganda", "Kampala in Kingdom of Buganda in 1800"),
    ("Kumasi", "1800-06-01", "Q722071", "https://en.wikipedia.org/wiki/Ashanti_Empire", "Kumasi capital of Ashanti Empire in 1800"),
    ("Honolulu", "1880-06-01", "Q156418", "https://en.wikipedia.org/wiki/Hawaiian_Kingdom", "Honolulu capital of Kingdom of Hawaii in 1880"),
    ("Honolulu", "2025-01-01", "Q30", "https://en.wikipedia.org/wiki/Hawaii", "Honolulu in United States in 2025"),
    ("Auckland", "1850-06-01", "Q8680", "https://en.wikipedia.org/wiki/Treaty_of_Waitangi", "Auckland in British Empire after 1840"),
    ("Auckland", "2025-01-01", "Q664", "https://en.wikipedia.org/wiki/New_Zealand", "Auckland in New Zealand in 2025"),
    ("Buenos Aires", "1789-06-01", "Q29", "https://en.wikipedia.org/wiki/Viceroyalty_of_the_R%C3%ADo_de_la_Plata", "Buenos Aires in Spanish Empire in 1789"),
    ("Buenos Aires", "1820-06-01", "Q414", "https://en.wikipedia.org/wiki/Argentine_Declaration_of_Independence", "Buenos Aires in Argentina after 1816"),
    ("Rio de Janeiro", "1789-06-01", "Q45", "https://en.wikipedia.org/wiki/Colonial_Brazil", "Rio de Janeiro in Portuguese Empire in 1789"),
    ("Rio de Janeiro", "1825-06-01", "Q155", "https://en.wikipedia.org/wiki/Independence_of_Brazil", "Rio de Janeiro in Brazil after 1822"),
    ("Mexico City", "1789-06-01", "Q29", "https://en.wikipedia.org/wiki/New_Spain", "Mexico City in Spanish Empire (New Spain) in 1789"),
    ("Mexico City", "1825-06-01", "Q96", "https://en.wikipedia.org/wiki/Mexican_War_of_Independence", "Mexico City in independent Mexico after 1821"),
    ("Toronto", "1800-06-01", "Q161885", "https://en.wikipedia.org/wiki/Upper_Canada", "Toronto in Kingdom of Great Britain in 1800"),
    ("Toronto", "1810-06-01", "Q8680", "https://en.wikipedia.org/wiki/Upper_Canada", "Toronto in British Empire after 1801"),
    ("Toronto", "1870-06-01", "Q16", "https://en.wikipedia.org/wiki/Canadian_Confederation", "Toronto in Canada after 1867"),
    # --- Baykonur / Kazakhstan & Aland (regression guard against anachronistic lease enclaves!) ---
    ("Baykonur", "1914-06-01", "Q34266", "https://en.wikipedia.org/wiki/Baikonur", "Baykonur in Russian Empire in 1914 (NOT separate Kazakhstan enclave!)"),
    ("Baykonur", "1979-06-01", "Q15180", "https://en.wikipedia.org/wiki/Baikonur", "Baykonur in USSR in 1979 (NOT separate Kazakhstan enclave!)"),
    ("Baykonur", "1995-06-01", "Q232", "https://en.wikipedia.org/wiki/Baikonur", "Baykonur in independent Kazakhstan after Dec 1991"),
    ("Mariehamn", "1910-06-01", "Q34266", "https://en.wikipedia.org/wiki/%C3%85land", "Aland Islands in Russian Empire in 1910"),
    ("Mariehamn", "1930-06-01", "Q33", "https://en.wikipedia.org/wiki/%C3%85land", "Aland Islands in independent Finland in 1930"),
    # --- Event Seam & Precision Suite (1789-1885 curated chain & 1886-2019 split/re-dated events!) ---
    ("Bamako", "1789-06-01", "Q762084", "https://en.wikipedia.org/wiki/Bamana_Empire", "Bamako in Bamana Empire in 1789"),
    ("Bamako", "1860-06-01", "Q762084", "https://en.wikipedia.org/wiki/Bamana_Empire", "Bamako in Bamana Empire before 1861 Battle of Segou"),
    ("Bamako", "1862-06-01", "Q536476", "https://en.wikipedia.org/wiki/Toucouleur_Empire", "Bamako in Toucouleur Empire after 10 Mar 1861 Battle of Segou (NOT 1871 Germany!)"),
    ("Bamako", "1875-06-01", "Q536476", "https://en.wikipedia.org/wiki/Toucouleur_Empire", "Bamako remains in Toucouleur Empire in 1875"),
    ("Djenné", "1860-06-01", "Q762084", "https://en.wikipedia.org/wiki/Bamana_Empire", "Djenne in Bamana Empire before 1861 Battle of Segou"),
    ("Djenné", "1862-06-01", "Q536476", "https://en.wikipedia.org/wiki/Toucouleur_Empire", "Djenne in Toucouleur Empire after 1861 Battle of Segou"),
    ("Athens", "1825-06-01", "Q12560", "https://en.wikipedia.org/wiki/Greek_War_of_Independence", "Athens under Ottoman Empire before 1830 London Protocol"),
    ("Athens", "1835-06-01", "Q41", "https://en.wikipedia.org/wiki/London_Protocol_(1830)", "Athens in independent Greece after 1830"),
    ("Athens", "1886-06-01", "Q41", "https://en.wikipedia.org/wiki/Kingdom_of_Greece", "Athens remains in Greece across 1886 (zero dataset-seam reversal!)"),
    ("Sofia", "1875-06-01", "Q12560", "https://en.wikipedia.org/wiki/Ottoman_Bulgaria", "Sofia in Ottoman Empire before 1878 Treaty of Berlin"),
    ("Sofia", "1880-06-01", "Q219", "https://en.wikipedia.org/wiki/Treaty_of_Berlin_(1878)", "Sofia in Bulgaria after 1878 Treaty of Berlin"),
    ("Sofia", "1886-06-01", "Q219", "https://en.wikipedia.org/wiki/Principality_of_Bulgaria", "Sofia remains in Bulgaria across 1886 (zero dataset-seam reversal!)"),
    ("Bucharest", "1875-06-01", "Q12560", "https://en.wikipedia.org/wiki/Treaty_of_Berlin_(1878)", "Bucharest under Ottoman suzerainty before 1878 Treaty of Berlin"),
    ("Bucharest", "1880-06-01", "Q218", "https://en.wikipedia.org/wiki/Treaty_of_Berlin_(1878)", "Bucharest in independent Romania after 1878"),
    ("Bucharest", "1886-06-01", "Q218", "https://en.wikipedia.org/wiki/Kingdom_of_Romania", "Bucharest remains in Romania across 1886"),
    ("Belgrade", "1875-06-01", "Q12560", "https://en.wikipedia.org/wiki/Treaty_of_Berlin_(1878)", "Belgrade under Ottoman suzerainty before 1878 Treaty of Berlin"),
    ("Belgrade", "1880-06-01", "Q403", "https://en.wikipedia.org/wiki/Treaty_of_Berlin_(1878)", "Belgrade in independent Serbia after 1878"),
    ("Belgrade", "1886-06-01", "Q403", "https://en.wikipedia.org/wiki/Kingdom_of_Serbia", "Belgrade remains in Serbia across 1886"),
    ("Stockholm", "1886-06-01", "Q62589", "https://en.wikipedia.org/wiki/Union_between_Sweden_and_Norway", "Stockholm in Sweden-Norway across 1886 (zero 1886 seam jump!)"),
    ("Oslo", "1886-06-01", "Q62589", "https://en.wikipedia.org/wiki/Union_between_Sweden_and_Norway", "Oslo in Sweden-Norway across 1886"),
    ("Oslo", "1906-06-01", "Q20", "https://en.wikipedia.org/wiki/Dissolution_of_the_union_between_Norway_and_Sweden", "Oslo in independent Norway after 1905"),
    ("Venice", "1790-06-01", "Q4948", "https://en.wikipedia.org/wiki/Republic_of_Venice", "Venice in Republic of Venice in 1790"),
    ("Venice", "1800-06-01", "Q153136", "https://en.wikipedia.org/wiki/Treaty_of_Campo_Formio", "Venice in Habsburg Monarchy after 1797 Treaty of Campo Formio"),
    ("Venice", "1860-06-01", "Q131964", "https://en.wikipedia.org/wiki/Kingdom_of_Lombardy%E2%80%93Venetia", "Venice in Austrian Empire in 1860"),
    ("Venice", "1868-06-01", "Q172579", "https://en.wikipedia.org/wiki/Treaty_of_Vienna_(1866)", "Venice in Kingdom of Italy after 1866 Treaty of Vienna"),
    ("Milan", "1855-06-01", "Q131964", "https://en.wikipedia.org/wiki/Kingdom_of_Lombardy%E2%80%93Venetia", "Milan in Austrian Empire before 1859 Treaty of Zurich"),
    ("Milan", "1860-06-01", "Q165154", "https://en.wikipedia.org/wiki/Treaty_of_Z%C3%BCrich", "Milan in Kingdom of Sardinia after 1859 Treaty of Zurich"),
    ("Rome", "1865-06-01", "Q170174", "https://en.wikipedia.org/wiki/Papal_States", "Rome still in Papal States before 1870 Capture of Rome"),
    ("Rome", "1875-06-01", "Q172579", "https://en.wikipedia.org/wiki/Capture_of_Rome", "Rome in Kingdom of Italy after 1870 Capture of Rome"),
    ("Bogota", "1815-06-01", "Q29", "https://en.wikipedia.org/wiki/Viceroyalty_of_New_Granada", "Bogota under Spain before 1819 Battle of Boyaca"),
    ("Bogota", "1825-06-01", "Q739", "https://en.wikipedia.org/wiki/Battle_of_Boyac%C3%A1", "Bogota in Colombia after 1819"),
    ("Caracas", "1815-06-01", "Q717", "https://en.wikipedia.org/wiki/Venezuelan_Declaration_of_Independence", "Caracas in independent Venezuela after 1811"),
    ("Lima", "1815-06-01", "Q29", "https://en.wikipedia.org/wiki/Viceroyalty_of_Peru", "Lima under Spain before 1821"),
    ("Lima", "1825-06-01", "Q419", "https://en.wikipedia.org/wiki/Peruvian_War_of_Independence", "Lima in independent Peru after 1821"),
    ("Santiago", "1815-06-01", "Q29", "https://en.wikipedia.org/wiki/Captaincy_General_of_Chile", "Santiago under Spain before 1818"),
    ("Santiago", "1825-06-01", "Q298", "https://en.wikipedia.org/wiki/Chilean_Declaration_of_Independence", "Santiago in independent Chile after 1818"),
    ("Quito", "1825-06-01", "Q736", "https://en.wikipedia.org/wiki/Battle_of_Pichincha", "Quito in Ecuador after 1822"),
    ("Asunción", "1815-06-01", "Q733", "https://en.wikipedia.org/wiki/Independence_of_Paraguay", "Asuncion in independent Paraguay after 1811"),
    ("Montevideo", "1835-06-01", "Q77", "https://en.wikipedia.org/wiki/Treaty_of_Montevideo_(1828)", "Montevideo in independent Uruguay after 1828"),
    ("Santo Domingo", "1850-06-01", "Q786", "https://en.wikipedia.org/wiki/Dominican_War_of_Independence", "Santo Domingo in Dominican Republic after 1844"),
    ("Port-au-Prince", "1810-06-01", "Q790", "https://en.wikipedia.org/wiki/Haitian_Declaration_of_Independence", "Port-au-Prince in independent Haiti after 1804"),
    ("Hanoi", "1850-06-01", "Q6500483", "https://en.wikipedia.org/wiki/Nguy%E1%BB%85n_dynasty", "Hanoi in Nguyen Dynasty in 1850"),
    ("Hanoi", "1886-06-01", "Q881", "https://en.wikipedia.org/wiki/Treaty_of_Hu%E1%BA%BF_(1884)", "Hanoi in Vietnam across 1886 (zero dataset-seam reversal!)"),
    ("Melbourne", "1895-06-01", "Q8680", "https://en.wikipedia.org/wiki/Federation_of_Australia", "Melbourne in British Empire before 1901 Federation"),
    ("Melbourne", "1905-06-01", "Q408", "https://en.wikipedia.org/wiki/Federation_of_Australia", "Melbourne in Australia after 1901 Federation"),
    ("Auckland", "1900-06-01", "Q8680", "https://en.wikipedia.org/wiki/Dominion_of_New_Zealand", "Auckland in British Empire before 1907 Dominion"),
    ("Auckland", "1910-06-01", "Q664", "https://en.wikipedia.org/wiki/Dominion_of_New_Zealand", "Auckland in New Zealand after 1907"),
    ("Honolulu", "1895-06-01", "Q156418", "https://en.wikipedia.org/wiki/Newlands_Resolution", "Honolulu in Hawaii before 1898 Newlands Resolution"),
    ("Honolulu", "1900-06-01", "Q30", "https://en.wikipedia.org/wiki/Newlands_Resolution", "Honolulu in United States after 1898"),
    ("Lemosos", "1875-06-01", "Q12560", "https://en.wikipedia.org/wiki/Cyprus_Convention", "Cyprus in Ottoman Empire before 1878 Cyprus Convention"),
    ("Lemosos", "1880-06-01", "Q8680", "https://en.wikipedia.org/wiki/Cyprus_Convention", "Cyprus in British Empire after 1878 Cyprus Convention"),
    ("Lemosos", "1914-06-01", "Q8680", "https://en.wikipedia.org/wiki/British_Cyprus", "Cyprus continuously British in 1914 (no 1913 Ottoman blip!)"),
    ("Beijing", "1912-03-01", "Q13426199", "https://en.wikipedia.org/wiki/Xinhai_Revolution", "Beijing in Republic of China after 12 Feb 1912 (decoupled from Neukamerun!)"),
    ("Tirana", "1912-12-15", "Q222", "https://en.wikipedia.org/wiki/Albanian_Declaration_of_Independence", "Tirana in Albania after 28 Nov 1912 (decoupled from Tibet!)"),
    ("Lhasa", "1913-01-15", "Q13426199", "https://en.wikipedia.org/wiki/Tibet_(1912%E2%80%931951)", "Lhasa still Republic of China before 13 Feb 1913 Tibetan proclamation"),
    ("Lhasa", "1913-03-01", "Q17252", "https://en.wikipedia.org/wiki/Tibet_(1912%E2%80%931951)", "Lhasa in Tibet after 13 Feb 1913"),
    ("Lhasa", "1946-06-01", "Q17252", "https://en.wikipedia.org/wiki/Tibet_(1912%E2%80%931951)", "Lhasa remains independent Tibet after WWII (NOT swept into Surrender of Japan!)"),
    ("Ljubljana", "1918-11-15", "Q36704", "https://en.wikipedia.org/wiki/Dissolution_of_Austria-Hungary", "Ljubljana stays Yugoslavia in Nov 1918 (no 1918-11-03 Austria reversal!)"),
    ("Zagreb", "1918-11-15", "Q36704", "https://en.wikipedia.org/wiki/Dissolution_of_Austria-Hungary", "Zagreb stays Yugoslavia in Nov 1918 (no 1918-11-03 Hungary reversal!)"),
    ("Uzhgorod", "1950-06-01", "Q15180", "https://en.wikipedia.org/wiki/Carpathian_Ruthenia", "Transcarpathia in USSR after 29 Jun 1945 treaty (NOT Czechoslovakia until 1991!)"),
    ("Vientiane", "1954-01-01", "Q819", "https://en.wikipedia.org/wiki/Kingdom_of_Laos", "Vientiane in independent Laos after 22 Oct 1953 (decoupled from Vietnam!)"),
    ("Hanoi", "1954-06-01", "Q142", "https://en.wikipedia.org/wiki/1954_Geneva_Conference", "Hanoi still French Indochina before 21 Jul 1954 Geneva Accords"),
    ("Hanoi", "1954-08-01", "Q881", "https://en.wikipedia.org/wiki/1954_Geneva_Conference", "Hanoi in Vietnam after 21 Jul 1954 Geneva Accords"),
    ("Omdurman", "1956-02-01", "Q1049", "https://en.wikipedia.org/wiki/History_of_Sudan", "Sudan independent on 1 Jan 1956"),
    ("Tunis", "1956-02-01", "Q142", "https://en.wikipedia.org/wiki/French_protectorate_of_Tunisia", "Tunis still French protectorate before 20 Mar 1956 (decoupled from Sudan!)"),
    ("Tunis", "1956-04-01", "Q948", "https://en.wikipedia.org/wiki/French_protectorate_of_Tunisia", "Tunis in independent Tunisia after 20 Mar 1956"),
    ("Tbilisi", "1991-05-01", "Q4962", "https://en.wikipedia.org/wiki/Act_of_Restoration_of_State_Independence_of_Georgia", "Tbilisi in independent Georgia after 9 Apr 1991 (decoupled from Baltics!)"),
    ("Dushanbe", "1991-09-07", "Q15180", "https://en.wikipedia.org/wiki/Tajikistan", "Dushanbe still USSR on 7 Sep 1991 (decoupled from Baltics!)"),
    ("Dushanbe", "1991-09-15", "Q863", "https://en.wikipedia.org/wiki/Tajikistan", "Dushanbe in independent Tajikistan after 9 Sep 1991"),
    ("Ljubljana", "1991-07-15", "Q215", "https://en.wikipedia.org/wiki/Ten-Day_War", "Ljubljana in independent Slovenia after 25 Jun 1991"),
    ("Zagreb", "1991-07-15", "Q224", "https://en.wikipedia.org/wiki/Croatian_War_of_Independence", "Zagreb in independent Croatia after 25 Jun 1991"),
]


# ---------------------------------------------------------------------------
# Historian-Used Names & Wikipedia Links for Every CShapes 2.0 Transition Date
# (Zero generic "Border Shift" / "Border Change" titles anywhere in the atlas!)
# date -> (title, kind, wiki_title)
# ---------------------------------------------------------------------------
CSHAPES_HISTORICAL_EVENT_CATALOG: dict[str, tuple[str, str, str]] = {
    "1888-09-17": ("British Protectorate of Brunei", "treaty", "Protectorate Agreement of 1888"),
    "1888-10-15": ("Charter of the Imperial British East Africa Company", "colonization", "Imperial British East Africa Company"),
    "1888-12-01": ("Anglo-German Togoland Border Agreement", "treaty", "Togoland"),
    "1890-08-20": ("Anglo-Portuguese Treaty of 1890", "treaty", "Anglo-Portuguese Treaty of 1890"),
    "1897-07-09": ("Franco-German Convention of 1897 (Togoland)", "treaty", "Togoland"),
    "1899-01-01": ("Establishment of the Northern Nigeria Protectorate", "colonization", "Northern Nigeria Protectorate"),
    "1920-12-24": ("Franco-British Boundary Agreement (1920)", "treaty", "Paulet–Newcombe Agreement"),
    "1923-09-29": ("Entry into Force of the Mandate for Palestine", "treaty", "Mandate for Palestine"),
    "1950-10-02": ("Battle of Chamdo (Incorporation of Tibet)", "annexation", "Battle of Chamdo"),
    "1888-12-31": ("British Protectorate over Afghanistan (Treaty of Gandamak)", "treaty", "Treaty of Gandamak"),
    "1889-01-01": ("Rudd Concession & Establishment of Rhodesia", "colonization", "British South Africa Company"),
    "1889-01-10": ("French Protectorate of Ivory Coast", "colonization", "French Ivory Coast"),
    "1889-05-02": ("Treaty of Wuchale (Italian Eritrea)", "treaty", "Treaty of Wuchale"),
    "1889-11-19": ("Establishment of Italian Somaliland", "colonization", "Italian Somaliland"),
    "1890-07-01": ("Heligoland–Zanzibar Treaty", "treaty", "Heligoland–Zanzibar Treaty"),
    "1891-01-01": ("Establishment of German East Africa", "colonization", "German East Africa"),
    "1891-03-24": ("Anglo-Italian Protocol (East Africa)", "treaty", "Uganda Protectorate"),
    "1891-06-10": ("British Central Africa Protectorate", "colonization", "British Central Africa Protectorate"),
    "1891-06-11": ("Anglo-Portuguese Treaty of 1891", "treaty", "Anglo-Portuguese Treaty of 1891"),
    "1892-03-08": ("Exclusive Agreement of 1892 (Trucial States)", "treaty", "Trucial States"),
    "1893-01-02": ("Consolidation of French Indochina", "colonization", "French Indochina"),
    "1893-03-15": ("British Solomon Islands Protectorate", "colonization", "British Solomon Islands"),
    "1893-10-03": ("Franco-Siamese Treaty of 1893 (French Laos)", "treaty", "Franco-Siamese crisis of 1893"),
    "1894-01-01": ("Establishment of French Guinea", "colonization", "French Guinea"),
    "1894-08-14": ("Lado Enclave Agreement (Congo Free State)", "treaty", "Lado Enclave"),
    "1895-01-01": ("Establishment of French Dahomey", "colonization", "French Dahomey"),
    "1895-02-21": ("Transvaal Protectorate over Swaziland", "treaty", "Swaziland"),
    "1895-06-16": ("Creation of French West Africa", "colonization", "French West Africa"),
    "1896-08-06": ("French Annexation of Madagascar", "annexation", "French Madagascar"),
    "1898-06-14": ("Anglo-French Convention of 1898", "treaty", "Anglo-French Convention of 1898"),
    "1899-01-19": ("Anglo-Egyptian Condominium of Sudan", "treaty", "Anglo-Egyptian Sudan"),
    "1899-03-24": ("German–Spanish Treaty of 1899", "treaty", "German–Spanish Treaty (1899)"),
    "1899-11-14": ("Tripartite Convention of 1899", "treaty", "Tripartite Convention"),
    "1901-01-01": ("Federation of Australia", "independence", "Federation of Australia"),
    "1902-05-15": ("Anglo-Ethiopian Treaty of 1902", "treaty", "Anglo-Ethiopian Treaty of 1902"),
    "1902-05-20": ("Independence of Cuba", "independence", "Republic of Cuba (1902–1959)"),
    "1902-08-07": ("Treaty of Vereeniging (British Swaziland)", "treaty", "Treaty of Vereeniging"),
    "1902-11-20": ("Cordillera of the Andes Boundary Award (1902)", "treaty", "Cordillera of the Andes Boundary Case"),
    "1903-11-03": ("Separation of Panama from Colombia", "independence", "Separation of Panama from Colombia"),
    "1903-11-17": ("Treaty of Petrópolis", "treaty", "Treaty of Petrópolis"),
    "1904-02-18": ("Franco-Siamese Treaty of 1904", "treaty", "French protectorate of Cambodia"),
    "1905-08-26": ("Dissolution of the Union between Norway and Sweden", "dissolution", "Dissolution of the union between Norway and Sweden"),
    "1907-03-23": ("Franco-Siamese Treaty of 1907", "treaty", "Franco-Siamese Treaty of 1907"),
    "1907-09-01": ("Proclamation of the Dominion of New Zealand", "independence", "Dominion of New Zealand"),
    "1909-03-10": ("Anglo-Siamese Treaty of 1909", "treaty", "Anglo-Siamese Treaty of 1909"),
    "1910-05-31": ("Formation of the Union of South Africa", "independence", "Union of South Africa"),
    "1910-06-16": ("Reversion of the Lado Enclave to Britain", "treaty", "Lado Enclave"),
    "1910-08-23": ("Japan–Korea Treaty of 1910", "annexation", "Japan–Korea Treaty of 1910"),
    "1912-03-30": ("Xinhai Revolution & Treaty of Fez (Neukamerun)", "regime_change", "Xinhai Revolution"),
    "1912-07-25": ("French Annexation of the Comoros", "annexation", "History of the Comoros"),
    "1912-10-18": ("Treaty of Ouchy (Italo-Turkish War)", "treaty", "Italo-Turkish War"),
    "1912-11-27": ("Franco-Spanish Treaty on Morocco", "treaty", "Treaty of Fez"),
    "1913-01-01": ("Proclamations of Independence of Albania & Tibet", "independence", "Albanian Declaration of Independence"),
    "1913-05-30": ("Treaty of London (1913)", "treaty", "Treaty of London (1913)"),
    "1913-08-10": ("Treaty of Bucharest (1913)", "treaty", "Treaty of Bucharest (1913)"),
    "1914-04-17": ("Russian Protectorate over Uriankhai (Tuva)", "annexation", "Uryankhay Krai"),
    "1914-07-03": ("Simla Accord (McMahon Line)", "treaty", "Simla Accord (1914)"),
    "1914-08-31": ("Allied Conquest of Togoland (WWI)", "occupation", "Togoland campaign"),
    "1914-11-03": ("Japanese Occupation of German Micronesia (WWI)", "occupation", "Japanese occupation of German Micronesia"),
    "1914-11-05": ("British Annexation of Cyprus", "annexation", "British Cyprus"),
    "1914-11-11": ("Australian Occupation of German New Guinea", "occupation", "Battle of Bita Paka"),
    "1915-07-02": ("Austro-Hungarian Campaign in Montenegro (WWI)", "occupation", "Montenegrin campaign"),
    "1915-07-05": ("United States Occupation of Haiti", "occupation", "United States occupation of Haiti"),
    "1915-08-16": ("South West Africa Campaign (WWI)", "occupation", "South West Africa campaign"),
    "1915-10-02": ("Central Powers Invasion of Serbia (WWI)", "occupation", "Serbian campaign of 1915"),
    "1916-03-04": ("Allied Victory in the Kamerun Campaign (WWI)", "occupation", "Kamerun campaign"),
    "1916-10-09": ("East African Campaign (WWI)", "occupation", "East African campaign (World War I)"),
    "1916-11-03": ("Anglo-Qatari Treaty of 1916", "treaty", "Qatar"),
    "1917-12-06": ("Finnish Declaration of Independence", "independence", "Finnish Declaration of Independence"),
    "1918-02-16": ("Act of Independence of Lithuania", "independence", "Act of Independence of Lithuania"),
    "1918-03-03": ("Treaty of Brest-Litovsk", "treaty", "Treaty of Brest-Litovsk"),
    "1918-05-07": ("Treaty of Bucharest (1918)", "treaty", "Treaty of Bucharest (1918)"),
    "1918-10-30": ("Armistice of Mudros (Independence of Yemen)", "treaty", "Armistice of Mudros"),
    "1918-11-03": ("Armistice of Villa Giusti", "treaty", "Armistice of Villa Giusti"),
    "1918-12-01": ("Creation of the Kingdom of Serbs, Croats and Slovenes", "unification", "Creation of Yugoslavia"),
    "1919-05-01": ("Treaty of Rawalpindi (Afghan Independence)", "independence", "Anglo-Afghan Treaty of 1919"),
    "1919-06-28": ("Treaty of Versailles", "treaty", "Treaty of Versailles"),
    "1919-09-10": ("Treaty of Saint-Germain-en-Laye", "treaty", "Treaty of Saint-Germain-en-Laye (1919)"),
    "1919-09-12": ("Bonin–Pichon Agreement (Libyan Frontier)", "treaty", "Italian Libya"),
    "1919-11-27": ("Treaty of Neuilly-sur-Seine", "treaty", "Treaty of Neuilly-sur-Seine"),
    "1920-02-10": ("Schleswig Plebiscites", "treaty", "1920 Schleswig plebiscites"),
    "1920-04-26": ("San Remo Conference (Middle East Mandates)", "treaty", "San Remo conference"),
    "1920-06-04": ("Treaty of Trianon", "treaty", "Treaty of Trianon"),
    "1920-06-28": ("League of Nations Mandate for Ruanda-Urundi", "treaty", "Ruanda-Urundi"),
    "1920-10-07": ("Żeligowski's Mutiny (Central Lithuania)", "occupation", "Żeligowski's Mutiny"),
    "1920-10-28": ("Treaty of Paris (1920) — Union of Bessarabia with Romania", "treaty", "Treaty of Paris (1920)"),
    "1920-12-17": ("League of Nations Mandate for New Guinea", "treaty", "Territory of New Guinea"),
    "1921-03-13": ("Mongolian Revolution of 1921", "independence", "Mongolian Revolution of 1921"),
    "1921-12-06": ("Anglo-Irish Treaty", "independence", "Anglo-Irish Treaty"),
    "1922-02-28": ("Unilateral Declaration of Egyptian Independence", "independence", "Unilateral Declaration of Egyptian Independence"),
    "1922-03-24": ("Salomón–Lozano Treaty", "treaty", "Salomón–Lozano Treaty"),
    "1922-07-20": ("League of Nations Mandate for French Togoland", "treaty", "French Togoland"),
    "1924-07-01": ("Anglo-Italian Treaty of 1924 (Jubaland)", "treaty", "Oltre Giuba"),
    "1925-12-06": ("Italian–Egyptian Border Agreement of 1925", "treaty", "Italian Libya"),
    "1932-09-23": ("Unification of Saudi Arabia", "unification", "Unification of Saudi Arabia"),
    "1932-10-03": ("Independence of the Kingdom of Iraq", "independence", "Kingdom of Iraq"),
    "1934-08-15": ("End of the United States Occupation of Haiti", "liberation", "United States occupation of Haiti"),
    "1937-04-01": ("Establishment of the Crown Colony of Aden", "colonization", "Colony of Aden"),
    "1938-07-21": ("Chaco Peace Treaty", "treaty", "Chaco War"),
    "1940-09-07": ("Treaty of Craiova (Southern Dobruja)", "treaty", "Treaty of Craiova"),
    "1941-03-20": ("Allied Liberation of Somaliland (WWII)", "liberation", "East African campaign (World War II)"),
    "1941-05-19": ("Battle of Amba Alagi (British Administration of Eritrea)", "liberation", "Battle of Amba Alagi (1941)"),
    "1942-04-22": ("Allied Defense of Iceland (WWII)", "occupation", "Occupation of Iceland"),
    "1943-05-13": ("End of the North African Campaign (Allied Libya)", "liberation", "North African campaign"),
    "1944-06-17": ("Founding of the Republic of Iceland", "independence", "Founding of the Republic of Iceland"),
    "1945-08-17": ("Proclamation of Indonesian Independence", "independence", "Proclamation of Indonesian Independence"),
    "1946-01-01": ("Franco-Syrian Independence Agreement", "independence", "Syria"),
    "1946-05-25": ("Treaty of London (Independence of Jordan)", "independence", "Treaty of London (1946)"),
    "1948-01-04": ("Independence of Burma", "independence", "Burma Independence Act 1947"),
    "1948-02-04": ("Independence of Ceylon (Sri Lanka)", "independence", "Ceylon Independence Act 1947"),
    "1948-07-22": ("Newfoundland Referendum (Confederation with Canada)", "unification", "1948 Newfoundland referendums"),
    "1949-01-01": ("Indo-Bhutan Treaty of 1949", "treaty", "Treaty of Punakha"),
    "1949-12-08": ("Retreat of the Republic of China to Taiwan", "regime_change", "Retreat of the government of the Republic of China to Taiwan"),
    "1949-12-29": ("Retention of Netherlands New Guinea", "treaty", "Netherlands New Guinea"),
    "1950-04-01": ("Trust Territory of Somaliland", "treaty", "Trust Territory of Somaliland"),
    "1951-12-24": ("Independence of Libya", "independence", "Kingdom of Libya"),
    "1952-09-15": ("Federation of Ethiopia and Eritrea", "unification", "Federation of Ethiopia and Eritrea"),
    "1953-11-09": ("Independence of Cambodia", "independence", "French protectorate of Cambodia"),
    "1954-05-01": ("Geneva Conference (Partition of Vietnam & Independence of Laos)", "treaty", "1954 Geneva Conference"),
    "1956-01-01": ("Independence of Sudan", "independence", "Sudan"),
    "1957-03-06": ("Independence of Ghana", "independence", "Ghana Independence Act 1957"),
    "1957-08-31": ("Malayan Declaration of Independence", "independence", "Malayan Declaration of Independence"),
    "1958-10-02": ("Independence of Guinea", "independence", "1958 Guinean constitutional referendum"),
    "1960-04-27": ("Independence of Togo", "independence", "Togo"),
    "1960-06-26": ("Independence of Madagascar", "independence", "Malagasy Republic"),
    "1960-06-30": ("Independence of the Democratic Republic of the Congo", "independence", "Belgian Congo"),
    "1960-07-01": ("Independence & Unification of Somalia", "independence", "Somali Republic"),
    "1960-08-01": ("Independence of Dahomey (Benin)", "independence", "Republic of Dahomey"),
    "1960-08-03": ("Independence of Niger", "independence", "Niger"),
    "1960-08-05": ("Independence of Upper Volta (Burkina Faso)", "independence", "Republic of Upper Volta"),
    "1960-08-07": ("Independence of Ivory Coast", "independence", "Ivory Coast"),
    "1960-08-11": ("Independence of Chad", "independence", "Chad"),
    "1960-08-13": ("Independence of the Central African Republic", "independence", "Central African Republic"),
    "1960-08-15": ("Independence of the Republic of the Congo", "independence", "Republic of the Congo"),
    "1960-08-16": ("London–Zurich Agreements (Independence of Cyprus)", "independence", "London and Zürich Agreements"),
    "1960-08-17": ("Independence of Gabon", "independence", "Gabon"),
    "1960-09-22": ("Independence of Mali (Dissolution of the Mali Federation)", "independence", "Mali Federation"),
    "1961-04-27": ("Independence of Sierra Leone", "independence", "Sierra Leone Independence Act 1961"),
    "1961-06-19": ("Independence of Kuwait", "independence", "Kuwait"),
    "1961-10-01": ("Reunification of British Southern Cameroons with Cameroon", "unification", "1961 British Cameroons referendum"),
    "1961-12-09": ("Independence of Tanganyika", "independence", "Tanganyika Independence Act 1961"),
    "1962-07-01": ("Independence of Rwanda and Burundi", "independence", "Ruanda-Urundi"),
    "1962-08-06": ("Independence of Jamaica", "independence", "Jamaica Independence Act 1962"),
    "1962-08-15": ("New York Agreement (West New Guinea)", "treaty", "New York Agreement"),
    "1962-08-31": ("Independence of Trinidad and Tobago", "independence", "Trinidad and Tobago Independence Act 1962"),
    "1962-10-09": ("Independence of Uganda", "independence", "Uganda Independence Act 1962"),
    "1963-05-01": ("Transfer of West New Guinea to Indonesia", "treaty", "United Nations Temporary Executive Authority"),
    "1963-09-16": ("Malaysia Agreement (Formation of Malaysia)", "unification", "Malaysia Agreement"),
    "1963-12-12": ("Independence of Kenya", "independence", "Kenya Independence Act 1963"),
    "1963-12-19": ("Independence of the Sultanate of Zanzibar", "independence", "Sultanate of Zanzibar"),
    "1964-01-22": ("Independence of Zambia", "independence", "Zambia Independence Act 1964"),
    "1964-04-26": ("Union of Tanganyika and Zanzibar (Formation of Tanzania)", "unification", "Tanzania"),
    "1964-07-06": ("Independence of Malawi", "independence", "Malawi Independence Act 1964"),
    "1964-09-21": ("Independence of Malta", "independence", "Malta Independence Act 1964"),
    "1965-02-18": ("Independence of The Gambia", "independence", "Gambia Independence Act 1964"),
    "1965-08-09": ("Proclamation of Singapore", "independence", "Proclamation of Singapore"),
    "1965-11-11": ("Rhodesia's Unilateral Declaration of Independence", "independence", "Rhodesia's Unilateral Declaration of Independence"),
    "1966-05-26": ("Independence of Guyana", "independence", "Guyana Independence Act 1966"),
    "1966-09-30": ("Independence of Botswana", "independence", "Botswana Independence Act 1966"),
    "1966-10-04": ("Independence of Lesotho", "independence", "Lesotho Independence Act 1966"),
    "1966-11-30": ("Independence of Barbados", "independence", "Barbados Independence Act 1966"),
    "1967-11-30": ("Independence of South Yemen", "independence", "South Yemen"),
    "1968-03-12": ("Independence of Mauritius", "independence", "Mauritius Independence Act 1968"),
    "1968-09-06": ("Independence of Swaziland (Eswatini)", "independence", "Eswatini"),
    "1968-10-12": ("Independence of Equatorial Guinea", "independence", "Equatorial Guinea"),
    "1970-10-10": ("Independence of Fiji", "independence", "Fiji Independence Act 1970"),
    "1971-09-03": ("Independence of Qatar", "independence", "Qatar"),
    "1971-12-02": ("Formation of the United Arab Emirates", "independence", "United Arab Emirates"),
    "1971-12-16": ("Bangladesh Liberation War (Independence of Bangladesh)", "independence", "Bangladesh Liberation War"),
    "1973-07-10": ("Independence of The Bahamas", "independence", "Bahamas Independence Act 1973"),
    "1974-09-10": ("Independence of Guinea-Bissau", "independence", "Guinea-Bissau War of Independence"),
    "1975-05-01": ("Fall of Saigon & Reunification of Vietnam", "unification", "Fall of Saigon"),
    "1975-06-25": ("Independence of Mozambique", "independence", "Mozambican War of Independence"),
    "1975-07-05": ("Independence of Cape Verde", "independence", "Cape Verde"),
    "1975-07-06": ("Independence of the Comoros", "independence", "Comoros"),
    "1975-09-16": ("Independence of Papua New Guinea", "independence", "Papua New Guinea Independence Act 1975"),
    "1975-11-11": ("Alvor Agreement (Independence of Angola)", "independence", "Alvor Agreement"),
    "1975-11-14": ("Madrid Accords (Partition of Spanish Sahara)", "treaty", "Madrid Accords"),
    "1975-11-25": ("Independence of Suriname", "independence", "Suriname"),
    "1976-07-17": ("Indonesian Annexation of East Timor", "annexation", "Indonesian invasion of East Timor"),
    "1977-06-27": ("Independence of Djibouti", "independence", "Djibouti"),
    "1978-07-07": ("Independence of the Solomon Islands", "independence", "Solomon Islands"),
    "1979-08-05": ("Algiers Agreement (1979) — Western Sahara", "treaty", "Mauritanian–Sahrawi Agreement"),
    "1981-09-21": ("Independence of Belize", "independence", "Belize Act 1981"),
    "1984-01-01": ("Independence of Brunei", "independence", "Brunei"),
    "1990-03-21": ("Independence of Namibia", "independence", "Namibian War of Independence"),
    "1990-05-22": ("Yemeni Unification", "unification", "Yemeni unification"),
    "1991-08-25": ("Declarations of Independence of Belarus & Moldova", "independence", "Declaration of State Sovereignty of Belarus"),
    "1991-09-01": ("Declarations of Independence of Uzbekistan & Kyrgyzstan", "independence", "Independence Day (Uzbekistan)"),
    "1991-09-06": ("Soviet Recognition of Baltic Independence (1991)", "independence", "Singing Revolution"),
    "1991-10-27": ("Independence of Turkmenistan", "independence", "Independence Day of Turkmenistan"),
    "1991-11-20": ("Independence of North Macedonia", "independence", "1991 Macedonian independence referendum"),
    "1992-04-27": ("Breakup of Yugoslavia (Slovenia, Croatia & Bosnia)", "dissolution", "Breakup of Yugoslavia"),
    "1993-05-24": ("Independence of Eritrea", "independence", "Eritrean War of Independence"),
    "2002-05-20": ("Restoration of Independence of Timor-Leste", "independence", "East Timor"),
    "2005-11-06": ("Dissolution of Yugoslavia (Serbia and Montenegro)", "regime_change", "Serbia and Montenegro"),
    "2006-06-12": ("Montenegrin Independence Referendum", "independence", "2006 Montenegrin independence referendum"),
    "2008-02-20": ("Kosovo Declaration of Independence", "independence", "2008 Kosovo declaration of independence"),
    "2011-07-09": ("Independence of South Sudan", "independence", "South Sudanese independence referendum"),
}
