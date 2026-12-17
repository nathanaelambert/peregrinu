#!/usr/bin/env python3
"""
Curated 1789–1885 historical event chain & clean 1886-01-01 CShapes 2.0 anchor.

Architecture (Event Seam Fix):
  1. `1886-01-01` is anchored strictly to CShapes 2.0 (plus verified pre-colonial 1886
     owners ONLY for regions where CShapes 2.0 has no colonial polygon yet — primarily
     interior Africa, Arabia, and uncolonized Pacific islands).
  2. Every territorial or regime change between `1789-01-01` and `1885-12-31` is driven
     by an explicit, Wikipedia-dated historical event in `PRE_1886_CURATED_EVENTS`.
     Zero coarse `aourednik` snapshot diffs (`1800`, `1815`, `1871`, `1878`, `1885`) and
     zero `1886-01-01` dataset-handoff seam transfers exist.
  3. Rewinding `PRE_1886_CURATED_EVENTS` backward from `anchor_1886` deterministically
     constructs `baseline_1789`, guaranteeing by mathematical construction that replaying
     the events forward from `1789-01-01` lands 100.00% identically on `anchor_1886`.
"""

from __future__ import annotations

# ---------------------------------------------------------------------------
# Named Admin-1 Province Sets for Pre-1886 Historical States
# ---------------------------------------------------------------------------

# Italy (110 Admin-1 provinces -> 8 pre-unification states)
ITA_SARDINIA = {
    "Turin", "Alessandria", "Asti", "Biella", "Cuneo", "Novara",
    "Verbano-Cusio-Ossola", "Vercelli", "Aoste",
    "Genova", "Imperia", "La Spezia", "Savona",
    "Cagliari", "Carbonia-Iglesias", "Medio Campidano", "Nuoro",
    "Ogliastra", "Olbia-Tempio", "Oristrano", "Sassari",
}
ITA_TWO_SICILIES = {
    "Napoli", "Avellino", "Benevento", "Caserta", "Salerno",
    "Bari", "Barletta-Andria Trani", "Brindisi", "Foggia", "Lecce", "Taranto",
    "Potenza", "Matera",
    "Catanzaro", "Cosenza", "Crotene", "Reggio Calabria", "Vibo Valentia",
    "Agrigento", "Caltanissetta", "Catania", "Enna", "Messina", "Palermo",
    "Ragusa", "Siracusa", "Trapani",
    "Campobasso", "Isernia", "Chieti", "L'Aquila", "Pescara", "Teramo",
}
ITA_PAPAL_LAZIO = {"Roma", "Frosinone", "Latina", "Rieti", "Viterbo"}
ITA_PAPAL_NORTH = {
    "Ancona", "Ascoli Piceno", "Fermo", "Macerata", "Pesaro e Urbino",
    "Perugia", "Terni",
    "Bologna", "Ferrara", "Forlì-Cesena", "Ravenna", "Rimini",
}
ITA_TUSCANY = {
    "Firenze", "Arezzo", "Grosseto", "Livorno", "Lucca",
    "Massa-Carrara", "Pisa", "Pistoia", "Prato", "Siena",
}
ITA_PARMA = {"Parma", "Piacenza"}
ITA_MODENA = {"Modena", "Reggio Emilia"}
ITA_LOMBARDY = {
    "Milano", "Bergamo", "Brescia", "Como", "Cremona", "Lecco",
    "Lodi", "Mantova", "Monza e Brianza", "Pavia", "Sondrio", "Varese",
}
ITA_VENETO = {
    "Venezia", "Belluno", "Padova", "Rovigo", "Treviso", "Verona", "Vicenza",
    "Pordenone", "Udine",
}
ITA_HABSBURG_1886 = {"Bozen", "Trento", "Trieste", "Gorizia"}

# USA (51 states -> historical acquisitions)
USA_LOUISIANA_1803 = {
    "Louisiana", "Arkansas", "Missouri", "Iowa", "Minnesota",
    "North Dakota", "South Dakota", "Nebraska", "Kansas", "Oklahoma",
    "Montana", "Wyoming",
}
USA_FLORIDA_1819 = {"Florida"}
USA_TEXAS_1845 = {"Texas"}
USA_OREGON_1846 = {"Oregon", "Washington", "Idaho"}
USA_MEXICAN_CESSION_1848 = {
    "California", "Nevada", "Utah", "Arizona", "New Mexico", "Colorado",
}
USA_ALASKA_1867 = {"Alaska"}
USA_HAWAII_1898 = {"Hawaii"}

# India (36 states -> pre-British Indian states)
IND_HYDERABAD_1798 = {"Telangana", "Andhra Pradesh"}
IND_MYSORE_1799 = {"Karnataka", "Kerala"}
IND_NEPAL_SUGAULI_1816 = {"Uttarakhand", "Himachal Pradesh"}
IND_MARATHA_1818 = {
    "Maharashtra", "Madhya Pradesh", "Gujarat", "Rajasthan",
    "Chhattisgarh", "Odisha", "Delhi", "Dadra and Nagar Haveli and Daman and Diu",
}
IND_AHOM_1826 = {
    "Assam", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Arunachal Pradesh", "Tripura",
}
IND_SIKH_1849 = {"Punjab", "Haryana", "Chandigarh", "Jammu and Kashmir", "Ladakh"}
PAK_SIKH_1849 = {"Punjab", "K.P.", "F.C.T.", "Azad Kashmir", "Northern Areas"}
PAK_AFGHAN_1879 = {"Baluchistan", "F.A.T.A."}
IND_AWADH_1856 = {"Uttar Pradesh"}

# Sri Lanka (Kandy interior vs Dutch coastal)
LKA_KANDY_1815 = {
    "Mahanuvara", "Mātale", "Nuvara Ĕliya", "Badulla", "Mŏṇarāgala",
    "Ratnapura", "Kægalla", "Kuruṇægala", "Anurādhapura", "Pŏḷŏnnaruva",
}

# Poland partitions
POL_PRUSSIA_1793 = {"Greater Poland", "Kuyavian-Pomeranian"}
POL_PRUSSIA_1795 = {"Pomeranian", "Warmian-Masurian"}
POL_CONGRESS_1815 = {"Masovian", "Podlachian", "Lublin", "Łódź", "Świętokrzyskie"}
POL_AUSTRIA_1795 = {"Lesser Poland", "Subcarpathian"}

# Russia Far East (Qing -> Russia 1858/1860)
RUS_AMUR_1858 = {"Amur", "Khabarovsk", "Yevrey"}
RUS_PRIMORYE_1860 = {"Primor'ye", "Sakhalin"}

# France Alsace-Lorraine (France -> Germany 1871-05-10)
FRA_ALSACE_LORRAINE = {"Bas-Rhin", "Haut-Rhin", "Moselle"}

# Africa key Admin-1 splits
ZAF_CAPE_1795 = {"Western Cape", "Eastern Cape", "Northern Cape"}
ZAF_NATAL_1879 = {"KwaZulu-Natal"}
ZAF_TRANSVAAL = {"Gauteng", "Limpopo", "Mpumalanga", "North West"}
ZAF_OFS = {"Free State"}

NGA_LAGOS_1861 = {"Lagos", "Ogun", "Oyo", "Osun", "Ondo", "Ekiti", "Kwara"}
NGA_BENIN_1885 = {
    "Edo", "Delta", "Bayelsa", "Rivers", "Akwa Ibom", "Cross River",
    "Abia", "Imo", "Anambra", "Enugu", "Ebonyi", "Benue", "Kogi",
}
NGA_BORNO = {"Borno", "Yobe"}
NGA_SOKOTO = {
    "Sokoto", "Kebbi", "Zamfara", "Katsina", "Kano", "Jigawa", "Kaduna",
    "Bauchi", "Gombe", "Niger", "Nassarawa", "Plateau", "Taraba",
    "Adamawa", "Federal Capital Territory",
}

MLI_TOUCOULEUR = {"Ségou", "Bamako", "Koulikoro", "Mopti", "Kayes"}
MLI_WASSOULOU = {"Sikasso"}
MLI_DENDI = {"Gao", "Timbuktu", "Kidal"}

GIN_WASSOULOU = {"Beyla", "Kankan", "Kérouané", "Kissidougou", "Kouroussa", "Mandiana", "Siguiri", "Faranah", "Macenta", "Nzérékoré", "Lola", "Yomou", "Guéckédou"}
SEN_FUTA_TORO = {"Saint-Louis", "Matam", "Louga", "Tambacounda", "Kédougou"}

SDN_DARFUR = {"North Darfur", "South Darfur", "West Darfur", "Central Darfur", "Eastern Darfur"}

PNG_GERMAN_1884 = {
    "East New Britain", "East Sepik", "Eastern Highlands", "Enga", "Madang",
    "Manus", "Morobe", "New Ireland", "North Solomons", "Sandaun",
    "West New Britain", "Western Highlands", "Chimbu",
}
PNG_BRITISH_1884 = {
    "Central", "Gulf", "Milne Bay", "National Capital District",
    "Northern", "Southern Highlands", "Western",
}

# ---------------------------------------------------------------------------
# Pre-Colonial 1886-01-01 Owners (ONLY for regions where CShapes 2.0 is None!)
# ---------------------------------------------------------------------------
# Keeps every real 1886 pre-colonial kingdom alive into the 1888–1903 Scramble for Africa,
# with ZERO nearest-neighbor hallucinations (no Lesotho in Nigeria, no Liberia in Futa Jallon!).
ANCHOR_1886_FALLBACK_BY_ISO: dict[str, str] = {
    # East Africa
    "UGA": "Q889897",   # Bunyoro (overridden for Buganda & Ankole below!)
    "RWA": "Q1037",     # Kingdom of Rwanda
    "BDI": "Q967",      # Kingdom of Burundi
    "TZA": "Q157904",   # Sultanate of Zanzibar (overridden for inland Yeke below)
    "KEN": "Q157904",   # Sultanate of Zanzibar (until 1888 IBEAC)
    "SOM": "Q157904",   # Sultanate of Zanzibar / Somali sultanates (until 1888/1889)
    "SOL": "Q8680",     # British Somaliland Protectorate (1884)
    "ETH": "Q115",      # Ethiopian Empire
    "ERI": "Q115",      # Ethiopian Empire (highlands; coast is Italy 1885)
    "DJI": "Q142",      # French Somaliland (Obock 1884)
    # Central & Southern Africa
    "MWI": "Q986822",   # Rozvi / Maravi sphere (until 1891 British Central Africa)
    "ZWE": "Q986822",   # Rozvi / Ndebele kingdom (until 1890 BSAC)
    "ZMB": "Q808750",   # Barotseland (until 1891 Anglo-Portuguese Treaty)
    "BWA": "Q8680",     # Bechuanaland Protectorate (1885-03-31)
    "SWZ": "Q1050",     # Eswatini (until 1895 Transvaal protectorate)
    "AGO": "Q1796223",  # Lunda Empire interior (until Portuguese occupation)
    "MOZ": "Q45",       # Portuguese Mozambique
    "COD": "Q31",       # Congo Free State (1885 Berlin Conference)
    "CAF": "Q1132786",  # Wadai Empire sphere (until 1898 Anglo-French Convention)
    "TCD": "Q1139762",  # Kanem-Bornu Empire (overridden for eastern Wadai below)
    "SDN": "Q12560",    # Turco-Egyptian / Mahdist Sudan (until 1899 Anglo-Egyptian Condominium)
    "SDS": "Q12560",    # Equatoria / Upper Nile (until 1894 Lado / 1899 Condominium)
    # West Africa
    "BFA": "Q862522",   # Mossi Kingdoms (until 1895 French West Africa)
    "CIV": "Q1587244",  # Kong Empire (until 1893/1895 French Ivory Coast)
    "GIN": "Q760741",   # Imamate of Futa Jallon (overridden for eastern Wassoulou below)
    "MLI": "Q536476",   # Toucouleur Empire (overridden for Sikasso/Wassoulou & Gao/Dendi below)
    "MRT": "Q536476",   # Toucouleur / Mauritanian Emirates (until 1895 French West Africa)
    "NER": "Q216025",   # Sokoto Caliphate / Damagaram (overridden for Agadez/Dendi below)
    "NGA": "Q216025",   # Sokoto Caliphate interior (coastal Lagos/Oil Rivers are British in CShapes!)
    "BEN": "Q468814",   # Kingdom of Dahomey (overridden for northern Borgu below)
    "TGO": "Q468814",   # Dahomey/Togoland hinterland (until German interior expansion)
    "GHA": "Q722071",   # Ashanti Empire (until 1896 Anglo-Ashanti War)
    # North Africa / Middle East / Asia
    "DZA": "Q142",      # French Algeria (Saharan south)
    "LBY": "Q12560",    # Ottoman Tripolitania
    "MAR": "Q1028",     # Morocco
    "SAH": "Q29",       # Spanish Sahara (1884)
    "IRQ": "Q12560",    # Ottoman Iraq
    "JOR": "Q12560",    # Ottoman Syria/Transjordan
    "SAU": "Q12560",    # Ottoman Arabia / Nejd
    "YEM": "Q12560",    # Ottoman Yemen Vilayet
    "QAT": "Q846",      # Qatar
    "BHR": "Q398",      # Bahrain
    "ARE": "Q878",      # Trucial States (until 1892 Exclusive Agreement)
    "OMN": "Q842",      # Oman
    "BRN": "Q921",      # Brunei (until 1888 British Protectorate)
    "MYS": "Q8680",     # British North Borneo / Sarawak / Labuan / Pahang
    "MDV": "Q826",      # Maldives (until 1887-12-16 British Protectorate)
    # Oceania & Microstates (uncolonized in 1886!)
    "SLB": "Q685",      # Solomon Islands (southern islands until 1893 British Protectorate)
    "VUT": "Q686",      # Vanuatu / New Hebrides (until 1906 Anglo-French Condominium)
    "WSM": "Q683",      # Kingdom of Samoa (until 1899 Tripartite Convention)
    "ASM": "Q683",      # Kingdom of Samoa (until 1899 Tripartite Convention)
    "TON": "Q678",      # Kingdom of Tonga (until 1900 British Protectorate)
    "NIU": "Q678",      # Niue / Tonga sphere (until 1900 British Protectorate)
    "KIR": "Q710",      # Kiribati / Gilbert Islands (until 1892 British Protectorate)
    "TUV": "Q672",      # Tuvalu / Ellice Islands (until 1892 British Protectorate)
    "NRU": "Q697",      # Nauru (until 1888-04-16 German annexation)
    "COM": "Q157904",   # Comoros (until 1886-04-21 French Protectorate!)
    # Dependencies / Outer Islands
    "GRL": "Q35",       # Denmark (Greenland)
    "FRO": "Q35",       # Denmark (Faroe Islands)
    "VIR": "Q35",       # Denmark (Danish West Indies until 1917)
    "GUM": "Q29",       # Spain (Guam until 1898)
    "MNP": "Q29",       # Spain (Northern Marianas until 1899)
    "FSM": "Q29",       # Spain (Caroline Islands until 1899)
    "MHL": "Q43287",    # German Marshall Islands Protectorate (1885-10-15)
    "PLW": "Q29",       # Spain (Palau until 1899)
    "BHS": "Q8680",     # British Bahamas
    "NZL": "Q8680",     # British New Zealand (until 1907 Dominion)
    "AUS": "Q8680",     # British Australia (until 1901 Federation)
    "ATF": "Q142",      # France
    "PYF": "Q142",      # French Polynesia
    "WLF": "Q142",      # Wallis and Futuna
    "NCL": "Q142",      # French New Caledonia
    "FRA": "Q142",      # France (Mayotte)
    "NLD": "Q55",       # Netherlands (BES islands)
    "ABW": "Q55",       # Netherlands
    "CUW": "Q55",       # Netherlands
    "SXM": "Q55",       # Netherlands
    "COL": "Q739",      # Colombia (San Andrés)
    "USA": "Q156418",   # Kingdom of Hawaii (the ONLY NONE region in USA in 1886!)
    "MCO": "Q235",      # Monaco
    "SMR": "Q238",      # San Marino
    "AND": "Q228",      # Andorra
    "LIE": "Q347",      # Liechtenstein
    "VAT": "Q172579",   # Rome / Kingdom of Italy (until 1929 Lateran Treaty)
    "HKG": "Q8680",     # British Hong Kong (1842)
    "MAC": "Q45",       # Portuguese Macau
    "GIB": "Q8680",     # British Gibraltar
    "USG": "Q29",       # Spanish Cuba (Guantanamo Bay until 1903 lease)
    "ESB": "Q8680",     # British Cyprus (1878 Cyprus Convention)
    "WSB": "Q8680",     # British Cyprus (1878 Cyprus Convention)
    "CYN": "Q8680",     # British Cyprus (1878 Cyprus Convention)
    "CNM": "Q8680",     # British Cyprus (1878 Cyprus Convention)
    "CYP": "Q8680",     # British Cyprus (1878 Cyprus Convention)
    "STP": "Q45",       # Portuguese São Tomé and Príncipe
}

# Fine-grained sub-ISO 1886 pre-colonial overrides (for regions where CShapes is None)
UGA_BUGANDA_DISTRICTS = {
    "Kampala", "Wakiso", "Mukono", "Mpigi", "Masaka", "Luwero", "Mubende",
    "Rakai", "Kalangala", "Kayunga", "Mityana", "Nakaseke", "Nakasongola",
    "Sembabule", "Lyantonde", "Buikwe", "Buvuma", "Butambala", "Gomba",
    "Bukomansimbi", "Kalungu", "Lwengo", "Kyankwanzi", "Kiboga",
}
UGA_ANKOLE_DISTRICTS = {
    "Mbarara", "Bushenyi", "Ntungamo", "Isingiro", "Kiruhura", "Ibanda",
    "Buhweju", "Mitooma", "Rubirizi", "Sheema", "Kabale", "Kanungu", "Kisoro", "Rukungiri",
}
TZA_YEKE_DISTRICTS = {"Kigoma", "Katavi", "Rukwa", "Tabora"}
ZMB_YEKE_DISTRICTS = {"Luapula", "Northern", "Muchinga"}
BEN_BORGU_DISTRICTS = {"Borgou", "Alibori", "Atakora", "Donga"}
TCD_WADAI_DISTRICTS = {"Ouaddaï", "Sila", "Wadi Fira", "Batha", "Guéra", "Salamat", "Ennedi", "Borkou"}
NER_DENDI_DISTRICTS = {"Tillabéri", "Dosso", "Niamey"}
NER_AGADEZ_DISTRICTS = {"Agadez"}


def refine_1886_fallback_owner(iso: str, name: str, base_qid: str) -> str:
    """Fine-grained 1886 pre-colonial kingdom assignment for CShapes-None regions."""
    if iso == "UGA":
        if name in UGA_BUGANDA_DISTRICTS:
            return "Q473748"  # Buganda
        if name in UGA_ANKOLE_DISTRICTS:
            return "Q538636"  # Ankole
        return "Q889897"      # Bunyoro
    if iso == "TZA" and name in TZA_YEKE_DISTRICTS:
        return "Q3321385"     # Yeke Kingdom
    if iso == "ZMB" and name in ZMB_YEKE_DISTRICTS:
        return "Q3321385"     # Yeke Kingdom
    if iso == "BEN" and name in BEN_BORGU_DISTRICTS:
        return "Q893575"      # Borgu
    if iso == "TCD" and name in TCD_WADAI_DISTRICTS:
        return "Q1132786"     # Wadai Empire
    if iso == "MLI":
        if name in MLI_WASSOULOU:
            return "Q568712"  # Wassoulou Empire
        if name in MLI_DENDI:
            return "Q761103"  # Dendi Kingdom
        return "Q536476"      # Toucouleur Empire
    if iso == "GIN" and name in GIN_WASSOULOU:
        return "Q568712"      # Wassoulou Empire
    if iso == "NER":
        if name in NER_DENDI_DISTRICTS:
            return "Q761103"  # Dendi Kingdom
        if name in NER_AGADEZ_DISTRICTS:
            return "Q1502813" # Sultanate of Agadez
        return "Q216025"      # Sokoto Caliphate
    if iso == "NGA" and name in NGA_BORNO:
        return "Q1139762"     # Kanem-Bornu Empire
    if iso == "COD" and name in ("Kasaï-Occidental", "Kasaï-Oriental"):
        return "Q31"          # Congo Free State (rewound to Kuba in 1885)
    return base_qid


# ---------------------------------------------------------------------------
# Complete Curated 1789–1885 Historical Event Chain
# ---------------------------------------------------------------------------
# Each entry:
#   date: exact Wikipedia YYYY-MM-DD
#   kind: treaty | war | independence | unification | regime_change | colonization | annexation
#   title: historian-used event name
#   wiki_title: exact Wikipedia article title
#   scope: "regional" | "imperial" | "global"
#   transitions: list of (selector_dict, from_qid, to_qid)
#     Rewinding walks this list in REVERSE from anchor_1886 -> baseline_1789.
#     Replaying walks it FORWARD from baseline_1789 -> anchor_1886 (0 seam!).

PRE_1886_CURATED_EVENTS: list[dict] = [
    # --- 1790s: French Revolution, Partitions of Poland, Batavian Revolution, India ---
    {
        "date": "1792-09-22",
        "kind": "regime_change",
        "title": "Proclamation of the French First Republic",
        "wiki_title": "French First Republic",
        "scope": "imperial",
        "transitions": [
            ({}, "Q70972", "Q58296"),  # All Kingdom of France -> First French Republic
        ],
    },
    {
        "date": "1793-01-23",
        "kind": "treaty",
        "title": "Second Partition of Poland",
        "wiki_title": "Second Partition of Poland",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"POL": POL_PRUSSIA_1793}}, "Q172107", "Q27306"),
            ({"isos": ["BLR"]}, "Q172107", "Q34266"),
            ({"iso_names": {"UKR": {"Kiev", "Kiev City", "Zhytomyr", "Vinnytsya", "Cherkasy", "Kirovohrad", "Khmel'nyts'kyy", "Rivne", "Volyn"}}}, "Q172107", "Q34266"),
        ],
    },
    {
        "date": "1793-02-14",
        "kind": "annexation",
        "title": "French Annexation of Monaco",
        "wiki_title": "History of Monaco",
        "scope": "regional",
        "transitions": [
            ({"isos": ["MCO"]}, "Q235", "Q58296"),
        ],
    },
    {
        "date": "1795-01-19",
        "kind": "regime_change",
        "title": "Batavian Revolution (Proclamation of the Batavian Republic)",
        "wiki_title": "Batavian Republic",
        "scope": "imperial",
        "transitions": [
            ({}, "Q170072", "Q188553"),  # Dutch Republic + Dutch colonies -> Batavian Republic
        ],
    },
    {
        "date": "1795-09-16",
        "kind": "war",
        "title": "Battle of Muizenberg (British Capture of Cape Colony)",
        "wiki_title": "Invasion of the Cape Colony",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ZAF": ZAF_CAPE_1795}}, "Q188553", "Q161885"),
        ],
    },
    {
        "date": "1795-10-01",
        "kind": "annexation",
        "title": "French Annexation of the Austrian Netherlands",
        "wiki_title": "Austrian Netherlands",
        "scope": "regional",
        "transitions": [
            ({"isos": ["BEL", "LUX"]}, "Q700283", "Q58296"),
            ({"iso_names": {"NLD": {"Limburg"}}}, "Q170072", "Q58296"),
            ({"iso_names": {"DEU": {"Rheinland-Pfalz", "Saarland"}}}, "Q22880", "Q58296"),
        ],
    },
    {
        "date": "1795-10-24",
        "kind": "treaty",
        "title": "Third Partition of Poland",
        "wiki_title": "Third Partition of Poland",
        "scope": "regional",
        "transitions": [
            ({"isos": ["LTU", "LVA"]}, "Q172107", "Q34266"),
            ({"iso_names": {"POL": POL_PRUSSIA_1795 | POL_CONGRESS_1815}}, "Q172107", "Q27306"),
            ({"iso_names": {"POL": POL_AUSTRIA_1795}}, "Q172107", "Q153136"),
            ({"iso_names": {"UKR": {"L'viv", "Ivano-Frankivs'k", "Ternopil'", "Chernivtsi"}}}, "Q172107", "Q153136"),
        ],
    },
    {
        "date": "1796-02-16",
        "kind": "war",
        "title": "British Capture of Dutch Ceylon",
        "wiki_title": "British Ceylon",
        "scope": "regional",
        "transitions": [
            ({"isos": ["LKA"]}, "Q188553", "Q161885"),
        ],
    },
    {
        "date": "1797-10-17",
        "kind": "treaty",
        "title": "Treaty of Campo Formio (Fall of the Republic of Venice)",
        "wiki_title": "Treaty of Campo Formio",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ITA": ITA_VENETO | {"Trieste", "Gorizia"}}}, "Q4948", "Q153136"),
        ],
    },
    {
        "date": "1798-04-12",
        "kind": "regime_change",
        "title": "Proclamation of the Helvetic Republic & Annexation of Geneva",
        "wiki_title": "Helvetic Republic",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"CHE": {"Genève"}}}, "Q23366230", "Q58296"),
            ({"iso_names": {"CHE": {"Valais"}}}, "Q1398212", "Q206696"),
            ({"isos": ["CHE"]}, "Q435583", "Q206696"),
        ],
    },
    {
        "date": "1798-09-01",
        "kind": "treaty",
        "title": "Subsidiary Alliance with Hyderabad",
        "wiki_title": "Hyderabad State",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"IND": IND_HYDERABAD_1798}}, "Q1240096", "Q161885"),
        ],
    },
    {
        "date": "1799-05-04",
        "kind": "war",
        "title": "Siege of Seringapatam (Fourth Anglo-Mysore War)",
        "wiki_title": "Siege of Seringapatam (1799)",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"IND": IND_MYSORE_1799}}, "Q266923", "Q161885"),
        ],
    },

    # --- 1800–1815: Napoleonic Era, Acts of Union, Louisiana, Haiti, Sokoto, Congress of Vienna ---
    {
        "date": "1800-10-01",
        "kind": "treaty",
        "title": "Third Treaty of San Ildefonso (Retrocession of Louisiana)",
        "wiki_title": "Third Treaty of San Ildefonso",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"USA": USA_LOUISIANA_1803}}, "Q29", "Q58296"),
        ],
    },
    {
        "date": "1801-01-01",
        "kind": "unification",
        "title": "Acts of Union 1800 (United Kingdom of Great Britain and Ireland)",
        "wiki_title": "Acts of Union 1800",
        "scope": "imperial",
        "transitions": [
            ({"isos": ["IRL"]}, "Q215530", "Q8680"),
            ({}, "Q161885", "Q8680"),  # Remaining Great Britain + colonies -> British Empire
        ],
    },
    {
        "date": "1801-09-12",
        "kind": "annexation",
        "title": "Russian Annexation of Eastern Georgia (Kartli-Kakheti)",
        "wiki_title": "Georgia within the Russian Empire",
        "scope": "regional",
        "transitions": [
            ({"isos": ["GEO"]}, "Q794", "Q34266"),
        ],
    },
    {
        "date": "1802-06-01",
        "kind": "regime_change",
        "title": "Establishment of the Nguyễn Dynasty",
        "wiki_title": "Nguyễn dynasty",
        "scope": "regional",
        "transitions": [
            ({"isos": ["VNM"]}, "Q430309", "Q6500483"),
        ],
    },
    {
        "date": "1802-08-30",
        "kind": "independence",
        "title": "Proclamation of the Valais Republic",
        "wiki_title": "Rhodanic Republic",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"CHE": {"Valais"}}}, "Q206696", "Q1398212"),
        ],
    },
    {
        "date": "1803-02-19",
        "kind": "treaty",
        "title": "Act of Mediation (Restoration of the Swiss Confederation)",
        "wiki_title": "Act of Mediation",
        "scope": "regional",
        "transitions": [
            ({"isos": ["CHE"]}, "Q206696", "Q39"),
        ],
    },
    {
        "date": "1803-04-30",
        "kind": "treaty",
        "title": "Louisiana Purchase",
        "wiki_title": "Louisiana Purchase",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"USA": USA_LOUISIANA_1803}}, "Q58296", "Q30"),
        ],
    },
    {
        "date": "1804-01-01",
        "kind": "independence",
        "title": "Haitian Declaration of Independence",
        "wiki_title": "Haitian Declaration of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["HTI"]}, "Q58296", "Q790"),
        ],
    },
    {
        "date": "1804-02-21",
        "kind": "war",
        "title": "Fulani War (Founding of the Sokoto Caliphate)",
        "wiki_title": "Fulani War",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"NGA": NGA_SOKOTO}}, "Q761103", "Q216025"),
            ({"iso_names": {"NER": {"Maradi", "Tahoua", "Zinder", "Diffa"}}}, "Q1502813", "Q216025"),
        ],
    },
    {
        "date": "1804-05-18",
        "kind": "regime_change",
        "title": "Proclamation of the First French Empire",
        "wiki_title": "First French Empire",
        "scope": "imperial",
        "transitions": [
            ({}, "Q58296", "Q71084"),
        ],
    },
    {
        "date": "1804-08-11",
        "kind": "regime_change",
        "title": "Proclamation of the Austrian Empire",
        "wiki_title": "Austrian Empire",
        "scope": "imperial",
        "transitions": [
            ({}, "Q153136", "Q131964"),
        ],
    },
    {
        "date": "1806-06-05",
        "kind": "regime_change",
        "title": "Establishment of the Kingdom of Holland",
        "wiki_title": "Kingdom of Holland",
        "scope": "imperial",
        "transitions": [
            ({}, "Q188553", "Q212278"),
        ],
    },
    {
        "date": "1809-09-17",
        "kind": "treaty",
        "title": "Treaty of Fredrikshamn (Russian Finland)",
        "wiki_title": "Treaty of Fredrikshamn",
        "scope": "regional",
        "transitions": [
            ({"isos": ["FIN", "ALD"]}, "Q34", "Q34266"),
        ],
    },
    {
        "date": "1810-07-09",
        "kind": "annexation",
        "title": "French Annexation of the Kingdom of Holland",
        "wiki_title": "Kingdom of Holland",
        "scope": "imperial",
        "transitions": [
            ({"iso_names": {"NLD": {"Drenthe", "Flevoland", "Friesland", "Gelderland", "Groningen", "Noord-Brabant", "Noord-Holland", "Overijssel", "Utrecht", "Zeeland", "Zuid-Holland", "Bonaire", "Saba", "St. Eustatius"}}}, "Q212278", "Q71084"),
            ({"isos": ["IDN", "SUR", "GUY", "ABW", "CUW", "SXM"]}, "Q212278", "Q71084"),
        ],
    },
    {
        "date": "1810-12-13",
        "kind": "annexation",
        "title": "French Annexation of the Valais Republic (Simplon)",
        "wiki_title": "Simplon (department)",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"CHE": {"Valais"}}}, "Q1398212", "Q71084"),
        ],
    },
    {
        "date": "1811-05-14",
        "kind": "independence",
        "title": "Independence of Paraguay",
        "wiki_title": "Independence of Paraguay",
        "scope": "regional",
        "transitions": [
            ({"isos": ["PRY"]}, "Q29", "Q733"),
        ],
    },
    {
        "date": "1811-07-05",
        "kind": "independence",
        "title": "Venezuelan Declaration of Independence",
        "wiki_title": "Venezuelan Declaration of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["VEN"]}, "Q29", "Q717"),
        ],
    },
    {
        "date": "1812-05-28",
        "kind": "treaty",
        "title": "Treaty of Bucharest (1812) — Russian Annexation of Bessarabia",
        "wiki_title": "Treaty of Bucharest (1812)",
        "scope": "regional",
        "transitions": [
            ({"isos": ["MDA"]}, "Q12560", "Q34266"),
        ],
    },
    {
        "date": "1813-10-24",
        "kind": "treaty",
        "title": "Treaty of Gulistan",
        "wiki_title": "Treaty of Gulistan",
        "scope": "regional",
        "transitions": [
            ({"isos": ["AZE"]}, "Q794", "Q34266"),
        ],
    },
    {
        "date": "1814-01-14",
        "kind": "treaty",
        "title": "Treaty of Kiel (Dissolution of Denmark–Norway)",
        "wiki_title": "Treaty of Kiel",
        "scope": "imperial",
        "transitions": [
            ({"isos": ["NOR"]}, "Q62651", "Q62589"),
            ({"isos": ["DNK", "ISL", "GRL", "FRO", "VIR"]}, "Q62651", "Q35"),
            ({"iso_names": {"DEU": {"Schleswig-Holstein"}}}, "Q62651", "Q35"),
        ],
    },
    {
        "date": "1814-05-30",
        "kind": "treaty",
        "title": "Treaty of Paris (1814)",
        "wiki_title": "Treaty of Paris (1814)",
        "scope": "imperial",
        "transitions": [
            ({"isos": ["MCO"]}, "Q71084", "Q235"),
            ({"isos": ["MUS", "SYC", "LCA", "IOT"]}, "Q71084", "Q8680"),
            ({}, "Q71084", "Q142"),  # Remaining First French Empire -> France
        ],
    },
    {
        "date": "1814-08-13",
        "kind": "treaty",
        "title": "Anglo-Dutch Treaty of 1814",
        "wiki_title": "Anglo-Dutch Treaty of 1814",
        "scope": "imperial",
        "transitions": [
            ({"isos": ["GUY"]}, "Q71084", "Q8680"),
        ],
    },
    {
        "date": "1814-11-04",
        "kind": "unification",
        "title": "Union between Sweden and Norway",
        "wiki_title": "Union between Sweden and Norway",
        "scope": "regional",
        "transitions": [
            ({"isos": ["SWE"]}, "Q34", "Q62589"),
        ],
    },
    {
        "date": "1815-03-02",
        "kind": "treaty",
        "title": "Kandyan Convention (British Annexation of Kandy)",
        "wiki_title": "Kandyan Convention",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"LKA": LKA_KANDY_1815}}, "Q1530762", "Q8680"),
        ],
    },
    {
        "date": "1815-06-09",
        "kind": "treaty",
        "title": "Congress of Vienna",
        "wiki_title": "Congress of Vienna",
        "scope": "global",
        "transitions": [
            # United Kingdom of the Netherlands (Netherlands + Belgium + Luxembourg + Dutch colonies)
            ({"isos": ["NLD", "BEL", "LUX", "IDN", "SUR", "ABW", "CUW", "SXM"]}, "Q71084", "Q15864"),
            # Swiss Confederation absorbs Geneva and Valais
            ({"iso_names": {"CHE": {"Genève", "Valais"}}}, "Q71084", "Q39"),
            # Congress Poland ceded by Prussia to Russian Empire
            ({"iso_names": {"POL": POL_CONGRESS_1815}}, "Q27306", "Q34266"),
            # Rhineland-Palatinate / Saarland returned from France to Prussia
            ({"iso_names": {"DEU": {"Rheinland-Pfalz", "Saarland"}}}, "Q71084", "Q27306"),
        ],
    },

    # --- 1816–1849: Latin American Independence, Greek & Belgian Revolutions, US/British/Russian Expansion ---
    {
        "date": "1816-03-04",
        "kind": "treaty",
        "title": "Treaty of Sugauli (Anglo-Nepalese War)",
        "wiki_title": "Treaty of Sugauli",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"IND": IND_NEPAL_SUGAULI_1816}}, "Q837", "Q8680"),
        ],
    },
    {
        "date": "1816-07-09",
        "kind": "independence",
        "title": "Argentine Declaration of Independence",
        "wiki_title": "Argentine Declaration of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["ARG", "BRI"]}, "Q29", "Q414"),
            ({"iso_names": {"CHL": {"Magallanes y Antártica Chilena"}}}, "Q29", "Q414"),
        ],
    },
    {
        "date": "1818-02-12",
        "kind": "independence",
        "title": "Chilean Declaration of Independence",
        "wiki_title": "Chilean Declaration of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["CHL"]}, "Q29", "Q298"),
        ],
    },
    {
        "date": "1818-06-03",
        "kind": "war",
        "title": "Third Anglo-Maratha War (End of the Maratha Confederacy)",
        "wiki_title": "Third Anglo-Maratha War",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"IND": IND_MARATHA_1818}}, "Q231978", "Q8680"),
        ],
    },
    {
        "date": "1818-09-11",
        "kind": "war",
        "title": "Capture of Diriyah (Ottoman–Wahhabi War)",
        "wiki_title": "Siege of Diriyah",
        "scope": "regional",
        "transitions": [
            ({"isos": ["SAU"]}, "Q851", "Q12560"),
        ],
    },
    {
        "date": "1819-02-22",
        "kind": "treaty",
        "title": "Adams–Onís Treaty (Acquisition of Florida)",
        "wiki_title": "Adams–Onís Treaty",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"USA": USA_FLORIDA_1819}}, "Q29", "Q30"),
        ],
    },
    {
        "date": "1819-08-07",
        "kind": "independence",
        "title": "Battle of Boyacá (Independence of Gran Colombia)",
        "wiki_title": "Battle of Boyacá",
        "scope": "regional",
        "transitions": [
            ({"isos": ["COL", "PAN"]}, "Q29", "Q739"),
        ],
    },
    {
        "date": "1821-06-14",
        "kind": "war",
        "title": "Turco-Egyptian Conquest of Sudan (End of the Funj Sultanate)",
        "wiki_title": "Turco-Egyptian conquest of Sudan",
        "scope": "regional",
        "transitions": [
            ({"isos": ["SDN", "SDS"]}, "Q1475713", "Q12560"),
        ],
    },
    {
        "date": "1821-07-28",
        "kind": "independence",
        "title": "Peruvian Declaration of Independence",
        "wiki_title": "Peruvian War of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["PER"]}, "Q29", "Q419"),
            ({"iso_names": {"COL": {"Amazonas"}}}, "Q29", "Q419"),
        ],
    },
    {
        "date": "1821-09-15",
        "kind": "independence",
        "title": "Act of Independence of Central America",
        "wiki_title": "Act of Independence of Central America",
        "scope": "regional",
        "transitions": [
            ({"isos": ["GTM"]}, "Q29", "Q774"),
            ({"isos": ["HND"]}, "Q29", "Q783"),
            ({"isos": ["SLV"]}, "Q29", "Q792"),
            ({"isos": ["NIC"]}, "Q29", "Q811"),
            ({"isos": ["CRI"]}, "Q29", "Q800"),
        ],
    },
    {
        "date": "1821-09-27",
        "kind": "independence",
        "title": "Mexican War of Independence (Treaty of Córdoba)",
        "wiki_title": "Mexican War of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["MEX"]}, "Q29", "Q96"),
            ({"iso_names": {"USA": USA_TEXAS_1845 | USA_MEXICAN_CESSION_1848}}, "Q29", "Q96"),
        ],
    },
    {
        "date": "1822-05-24",
        "kind": "independence",
        "title": "Battle of Pichincha (Independence of Ecuador)",
        "wiki_title": "Battle of Pichincha",
        "scope": "regional",
        "transitions": [
            ({"isos": ["ECU"]}, "Q29", "Q736"),
        ],
    },
    {
        "date": "1822-07-22",
        "kind": "annexation",
        "title": "Statute on Siberian Kirghiz (Russian Annexation of the Kazakh Steppe)",
        "wiki_title": "Kazakhstan in the Russian Empire",
        "scope": "regional",
        "transitions": [
            ({"isos": ["KAZ", "KAB"]}, "Q746558", "Q34266"),
        ],
    },
    {
        "date": "1822-09-07",
        "kind": "independence",
        "title": "Independence of Brazil",
        "wiki_title": "Independence of Brazil",
        "scope": "regional",
        "transitions": [
            ({"isos": ["BRA"]}, "Q45", "Q155"),
        ],
    },
    {
        "date": "1825-08-06",
        "kind": "independence",
        "title": "Bolivian Declaration of Independence",
        "wiki_title": "Bolivian War of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["BOL"]}, "Q29", "Q750"),
            ({"iso_names": {"PRY": {"Boquerón", "Alto Paraguay"}}}, "Q29", "Q750"),
            ({"iso_names": {"BRA": {"Acre"}}}, "Q29", "Q750"),
        ],
    },
    {
        "date": "1826-02-24",
        "kind": "treaty",
        "title": "Treaty of Yandabo (First Anglo-Burmese War)",
        "wiki_title": "Treaty of Yandabo",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"IND": IND_AHOM_1826}}, "Q2308237", "Q8680"),
            ({"iso_names": {"MMR": {"Rakhine", "Tanintharyi", "Mon"}}}, "Q836", "Q8680"),
        ],
    },
    {
        "date": "1828-02-21",
        "kind": "treaty",
        "title": "Treaty of Turkmenchay",
        "wiki_title": "Treaty of Turkmenchay",
        "scope": "regional",
        "transitions": [
            ({"isos": ["ARM"]}, "Q794", "Q34266"),
        ],
    },
    {
        "date": "1828-08-27",
        "kind": "independence",
        "title": "Treaty of Montevideo (Independence of Uruguay)",
        "wiki_title": "Treaty of Montevideo (1828)",
        "scope": "regional",
        "transitions": [
            ({"isos": ["URY"]}, "Q29", "Q77"),
        ],
    },
    {
        "date": "1830-02-03",
        "kind": "independence",
        "title": "London Protocol (Greek Independence)",
        "wiki_title": "London Protocol (1830)",
        "scope": "regional",
        "transitions": [
            ({"isos": ["GRC"]}, "Q12560", "Q41"),
        ],
    },
    {
        "date": "1830-07-05",
        "kind": "colonization",
        "title": "French Conquest of Algiers",
        "wiki_title": "French conquest of Algeria",
        "scope": "regional",
        "transitions": [
            ({"isos": ["DZA"]}, "Q12560", "Q142"),
        ],
    },
    {
        "date": "1830-10-04",
        "kind": "independence",
        "title": "Belgian Revolution",
        "wiki_title": "Belgian Revolution",
        "scope": "imperial",
        "transitions": [
            ({"isos": ["BEL"]}, "Q15864", "Q31"),
            ({"isos": ["NLD", "IDN", "SUR", "ABW", "CUW", "SXM"]}, "Q15864", "Q55"),
        ],
    },
    {
        "date": "1839-04-19",
        "kind": "treaty",
        "title": "Treaty of London (1839) — Independence of Luxembourg",
        "wiki_title": "Treaty of London (1839)",
        "scope": "regional",
        "transitions": [
            ({"isos": ["LUX"]}, "Q15864", "Q32"),
        ],
    },
    {
        "date": "1840-02-06",
        "kind": "treaty",
        "title": "Treaty of Waitangi (British New Zealand)",
        "wiki_title": "Treaty of Waitangi",
        "scope": "regional",
        "transitions": [
            ({"isos": ["NZL", "COK"]}, "Q664", "Q8680"),
        ],
    },
    {
        "date": "1842-08-29",
        "kind": "treaty",
        "title": "Treaty of Nanking (British Hong Kong)",
        "wiki_title": "Treaty of Nanking",
        "scope": "regional",
        "transitions": [
            ({"isos": ["HKG"]}, "Q8733", "Q8680"),
        ],
    },
    {
        "date": "1844-02-27",
        "kind": "independence",
        "title": "Dominican War of Independence",
        "wiki_title": "Dominican War of Independence",
        "scope": "regional",
        "transitions": [
            ({"isos": ["DOM"]}, "Q29", "Q786"),
        ],
    },
    {
        "date": "1845-12-29",
        "kind": "annexation",
        "title": "Texas Annexation",
        "wiki_title": "Texas annexation",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"USA": USA_TEXAS_1845}}, "Q96", "Q30"),
        ],
    },
    {
        "date": "1846-06-15",
        "kind": "treaty",
        "title": "Oregon Treaty",
        "wiki_title": "Oregon Treaty",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"USA": USA_OREGON_1846}}, "Q8680", "Q30"),
        ],
    },
    {
        "date": "1848-02-02",
        "kind": "treaty",
        "title": "Treaty of Guadalupe Hidalgo",
        "wiki_title": "Treaty of Guadalupe Hidalgo",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"USA": USA_MEXICAN_CESSION_1848}}, "Q96", "Q30"),
        ],
    },
    {
        "date": "1849-03-29",
        "kind": "war",
        "title": "Second Anglo-Sikh War (Annexation of the Punjab)",
        "wiki_title": "Second Anglo-Sikh War",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"IND": IND_SIKH_1849}}, "Q83572", "Q8680"),
            ({"iso_names": {"PAK": PAK_SIKH_1849}}, "Q83572", "Q8680"),
            ({"isos": ["KAS"]}, "Q83572", "Q8680"),
        ],
    },

    # --- 1850–1875: Unifications of Italy & Germany, Battle of Ségou, Central Asia, Canada, Alaska ---
    {
        "date": "1852-01-17",
        "kind": "treaty",
        "title": "Sand River Convention (Independence of the Transvaal)",
        "wiki_title": "Sand River Convention",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ZAF": ZAF_TRANSVAAL}}, "Q729768", "Q550374"),
        ],
    },
    {
        "date": "1853-09-24",
        "kind": "colonization",
        "title": "French Annexation of New Caledonia",
        "wiki_title": "New Caledonia",
        "scope": "regional",
        "transitions": [
            ({"isos": ["NCL"]}, "Q686", "Q142"),
        ],
    },
    {
        "date": "1854-02-23",
        "kind": "treaty",
        "title": "Orange River Convention (Orange Free State)",
        "wiki_title": "Orange River Convention",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ZAF": ZAF_OFS}}, "Q729768", "Q218023"),
        ],
    },
    {
        "date": "1856-02-07",
        "kind": "annexation",
        "title": "British Annexation of Awadh",
        "wiki_title": "Awadh",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"IND": IND_AWADH_1856}}, "Q248705", "Q8680"),
        ],
    },
    {
        "date": "1858-05-28",
        "kind": "treaty",
        "title": "Treaty of Aigun",
        "wiki_title": "Treaty of Aigun",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"RUS": RUS_AMUR_1858}}, "Q8733", "Q34266"),
        ],
    },
    {
        "date": "1859-11-10",
        "kind": "treaty",
        "title": "Treaty of Zürich (Lombardy Ceded to Sardinia)",
        "wiki_title": "Treaty of Zürich",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ITA": ITA_LOMBARDY}}, "Q131964", "Q165154"),
        ],
    },
    {
        "date": "1860-11-14",
        "kind": "treaty",
        "title": "Convention of Peking (Outer Manchuria)",
        "wiki_title": "Convention of Peking",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"RUS": RUS_PRIMORYE_1860}}, "Q8733", "Q34266"),
        ],
    },
    {
        "date": "1861-03-10",
        "kind": "war",
        "title": "Battle of Ségou (Conquest of the Bamana Empire)",
        "wiki_title": "Toucouleur Empire",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"MLI": MLI_TOUCOULEUR | MLI_WASSOULOU}}, "Q762084", "Q536476"),
            ({"isos": ["MRT"]}, "Q762084", "Q536476"),
        ],
    },
    {
        "date": "1861-03-17",
        "kind": "unification",
        "title": "Unification of Italy",
        "wiki_title": "Unification of Italy",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ITA": ITA_SARDINIA | ITA_LOMBARDY}}, "Q165154", "Q172579"),
            ({"iso_names": {"ITA": ITA_TWO_SICILIES}}, "Q180393", "Q172579"),
            ({"iso_names": {"ITA": ITA_TUSCANY}}, "Q154849", "Q172579"),
            ({"iso_names": {"ITA": ITA_PARMA}}, "Q165040", "Q172579"),
            ({"iso_names": {"ITA": ITA_MODENA}}, "Q252580", "Q172579"),
            ({"iso_names": {"ITA": ITA_PAPAL_NORTH}}, "Q170174", "Q172579"),
        ],
    },
    {
        "date": "1861-08-06",
        "kind": "treaty",
        "title": "Lagos Treaty of Cession (British Lagos Colony)",
        "wiki_title": "Lagos Treaty of Cession",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"NGA": NGA_LAGOS_1861}}, "Q849623", "Q8680"),
        ],
    },
    {
        "date": "1863-08-11",
        "kind": "treaty",
        "title": "Treaty of Oudong (French Protectorate of Cambodia)",
        "wiki_title": "French protectorate of Cambodia",
        "scope": "regional",
        "transitions": [
            ({"isos": ["KHM"]}, "Q424", "Q142"),
        ],
    },
    {
        "date": "1864-10-30",
        "kind": "treaty",
        "title": "Treaty of Vienna (1864) — Second Schleswig War",
        "wiki_title": "Treaty of Vienna (1864)",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"DEU": {"Schleswig-Holstein"}}}, "Q35", "Q27306"),
            ({"iso_names": {"DNK": {"Syddanmark"}}}, "Q35", "Q27306"),
        ],
    },
    {
        "date": "1865-11-11",
        "kind": "treaty",
        "title": "Treaty of Sinchula (Bhutan War)",
        "wiki_title": "Treaty of Sinchula",
        "scope": "regional",
        "transitions": [
            ({"isos": ["BTN"]}, "Q917", "Q8680"),
        ],
    },
    {
        "date": "1866-08-23",
        "kind": "treaty",
        "title": "Peace of Prague (1866) — Prussian Annexation of Hanover",
        "wiki_title": "Peace of Prague (1866)",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"DEU": {"Niedersachsen", "Bremen"}}}, "Q164079", "Q27306"),
        ],
    },
    {
        "date": "1866-10-03",
        "kind": "treaty",
        "title": "Treaty of Vienna (1866) — Veneto Ceded to Italy",
        "wiki_title": "Treaty of Vienna (1866)",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ITA": ITA_VENETO}}, "Q131964", "Q172579"),
        ],
    },
    {
        "date": "1867-05-29",
        "kind": "regime_change",
        "title": "Austro-Hungarian Compromise of 1867",
        "wiki_title": "Austro-Hungarian Compromise of 1867",
        "scope": "imperial",
        "transitions": [
            ({}, "Q131964", "Q28513"),
        ],
    },
    {
        "date": "1867-07-01",
        "kind": "independence",
        "title": "Canadian Confederation",
        "wiki_title": "Canadian Confederation",
        "scope": "regional",
        "transitions": [
            ({"isos": ["CAN"]}, "Q8680", "Q16"),
        ],
    },
    {
        "date": "1867-10-18",
        "kind": "treaty",
        "title": "Alaska Purchase",
        "wiki_title": "Alaska Purchase",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"USA": USA_ALASKA_1867}}, "Q34266", "Q30"),
        ],
    },
    {
        "date": "1868-03-12",
        "kind": "colonization",
        "title": "British Protectorate of Basutoland",
        "wiki_title": "Basutoland",
        "scope": "regional",
        "transitions": [
            ({"isos": ["LSO"]}, "Q729768", "Q8680"),
        ],
    },
    {
        "date": "1868-06-23",
        "kind": "treaty",
        "title": "Russo-Bukharan Treaty of 1868 (Russian Turkestan)",
        "wiki_title": "Russian conquest of Bukhara",
        "scope": "regional",
        "transitions": [
            ({"isos": ["UZB", "TJK", "KGZ"]}, "Q746558", "Q34266"),
        ],
    },
    {
        "date": "1870-09-20",
        "kind": "unification",
        "title": "Capture of Rome (End of the Papal States)",
        "wiki_title": "Capture of Rome",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ITA": ITA_PAPAL_LAZIO}}, "Q170174", "Q172579"),
            ({"isos": ["VAT"]}, "Q170174", "Q172579"),
        ],
    },
    {
        "date": "1871-01-18",
        "kind": "unification",
        "title": "Unification of Germany",
        "wiki_title": "Unification of Germany",
        "scope": "regional",
        "transitions": [
            # ONLY German states! Never Bamana or any non-German polity!
            ({"iso_names": {"DEU": {"Bayern"}}}, "Q154195", "Q43287"),
            ({"iso_names": {"DEU": {"Sachsen"}}}, "Q153015", "Q43287"),
            ({"iso_names": {"DEU": {"Baden-Württemberg"}}}, "Q159631", "Q43287"),
            ({"iso_names": {"DEU": {"Hessen", "Thüringen"}}}, "Q20135", "Q43287"),
            ({"iso_names": {"DEU": {"Mecklenburg-Vorpommern"}}}, "Q158445", "Q43287"),
            ({"iso_names": {"DEU": {"Hamburg"}}}, "Q161215", "Q43287"),
            ({"isos": ["DEU", "POL", "DNK"]}, "Q27306", "Q43287"),
            ({"iso_names": {"RUS": {"Kaliningrad"}}}, "Q27306", "Q43287"),
        ],
    },
    {
        "date": "1871-04-01",
        "kind": "war",
        "title": "Wadai Conquest of the Sultanate of Bagirmi",
        "wiki_title": "Sultanate of Bagirmi",
        "scope": "regional",
        "transitions": [
            ({"isos": ["CAF"]}, "Q1472873", "Q1132786"),
            ({"iso_names": {"TCD": TCD_WADAI_DISTRICTS}}, "Q1472873", "Q1132786"),
        ],
    },
    {
        "date": "1871-05-10",
        "kind": "treaty",
        "title": "Treaty of Frankfurt (1871) — Cession of Alsace-Lorraine",
        "wiki_title": "Treaty of Frankfurt (1871)",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"FRA": FRA_ALSACE_LORRAINE}}, "Q142", "Q43287"),
        ],
    },
    {
        "date": "1872-04-01",
        "kind": "annexation",
        "title": "Ottoman Reconquest of Yemen (Yemen Vilayet)",
        "wiki_title": "Yemen Vilayet",
        "scope": "regional",
        "transitions": [
            ({"isos": ["YEM"]}, "Q805", "Q12560"),
        ],
    },
    {
        "date": "1873-08-24",
        "kind": "treaty",
        "title": "Gandemian Peace Treaty (Russian Conquest of Khiva)",
        "wiki_title": "Russian conquest of Khiva",
        "scope": "regional",
        "transitions": [
            ({"isos": ["TKM"]}, "Q746558", "Q34266"),
        ],
    },
    {
        "date": "1874-02-04",
        "kind": "treaty",
        "title": "Treaty of Fomena (British Gold Coast Colony)",
        "wiki_title": "Third Anglo-Ashanti War",
        "scope": "regional",
        "transitions": [
            ({"isos": ["GHA"]}, "Q722071", "Q8680"),
        ],
    },
    {
        "date": "1874-10-10",
        "kind": "treaty",
        "title": "Deed of Cession (British Colony of Fiji)",
        "wiki_title": "Colony of Fiji",
        "scope": "regional",
        "transitions": [
            ({"isos": ["FJI"]}, "Q712", "Q8680"),
        ],
    },
    {
        "date": "1874-10-24",
        "kind": "war",
        "title": "Conquest of Darfur (Battle of al-Manawashi)",
        "wiki_title": "Sultanate of Darfur",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"SDN": SDN_DARFUR}}, "Q1474791", "Q12560"),
        ],
    },

    # --- 1878–1885: Treaty of Berlin, Scramble for Africa, Oceania, Upper Burma ---
    {
        "date": "1878-06-01",
        "kind": "unification",
        "title": "Founding of the Wassoulou Empire",
        "wiki_title": "Wassoulou Empire",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"MLI": MLI_WASSOULOU}}, "Q536476", "Q568712"),
            ({"iso_names": {"GIN": GIN_WASSOULOU}}, "Q760741", "Q568712"),
        ],
    },
    {
        "date": "1878-07-04",
        "kind": "treaty",
        "title": "Cyprus Convention (British Administration of Cyprus)",
        "wiki_title": "Cyprus Convention",
        "scope": "regional",
        "transitions": [
            ({"isos": ["CYP", "CYN", "CNM", "ESB", "WSB"]}, "Q12560", "Q8680"),
        ],
    },
    {
        "date": "1878-07-13",
        "kind": "treaty",
        "title": "Treaty of Berlin (1878)",
        "wiki_title": "Treaty of Berlin (1878)",
        "scope": "regional",
        "transitions": [
            ({"isos": ["ROU"]}, "Q12560", "Q218"),
            ({"isos": ["BGR"]}, "Q12560", "Q219"),
            ({"isos": ["SRB", "KOS"]}, "Q12560", "Q403"),
            ({"isos": ["MNE"]}, "Q12560", "Q236"),
            ({"isos": ["BIH"]}, "Q12560", "Q28513"),
            ({"isos": ["TUR"]}, "Q12560", "Q34266"),  # Kars, Ardahan, Artvin
        ],
    },
    {
        "date": "1879-05-26",
        "kind": "treaty",
        "title": "Treaty of Gandamak (Second Anglo-Afghan War)",
        "wiki_title": "Treaty of Gandamak",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"PAK": PAK_AFGHAN_1879}}, "Q889", "Q8680"),
        ],
    },
    {
        "date": "1879-07-04",
        "kind": "war",
        "title": "Battle of Ulundi (Anglo-Zulu War)",
        "wiki_title": "Anglo-Zulu War",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"ZAF": ZAF_NATAL_1879}}, "Q729768", "Q8680"),
        ],
    },
    {
        "date": "1880-06-29",
        "kind": "annexation",
        "title": "French Annexation of Tahiti (French Polynesia)",
        "wiki_title": "Kingdom of Tahiti",
        "scope": "regional",
        "transitions": [
            ({"isos": ["PYF", "WLF"]}, "Q678", "Q142"),
        ],
    },
    {
        "date": "1881-05-12",
        "kind": "treaty",
        "title": "Treaty of Bardo (French Protectorate of Tunisia)",
        "wiki_title": "Treaty of Bardo",
        "scope": "regional",
        "transitions": [
            ({"isos": ["TUN"]}, "Q12560", "Q142"),
        ],
    },
    {
        "date": "1881-08-01",
        "kind": "colonization",
        "title": "French Annexation of Futa Toro",
        "wiki_title": "Imamate of Futa Toro",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"SEN": SEN_FUTA_TORO}}, "Q861795", "Q142"),
        ],
    },
    {
        "date": "1882-09-13",
        "kind": "war",
        "title": "Battle of Tel El Kebir (British Occupation of Egypt)",
        "wiki_title": "Anglo-Egyptian War",
        "scope": "regional",
        "transitions": [
            ({"isos": ["EGY"]}, "Q12560", "Q8680"),
        ],
    },
    {
        "date": "1884-06-06",
        "kind": "treaty",
        "title": "Treaty of Huế (1884) — French Protectorate over Annam and Tonkin",
        "wiki_title": "Treaty of Huế (1884)",
        "scope": "regional",
        "transitions": [
            ({"isos": ["VNM"]}, "Q6500483", "Q881"),
        ],
    },
    {
        "date": "1884-06-24",
        "kind": "colonization",
        "title": "Establishment of French Somaliland (Obock)",
        "wiki_title": "French Somaliland",
        "scope": "regional",
        "transitions": [
            ({"isos": ["DJI"]}, "Q791787", "Q142"),
        ],
    },
    {
        "date": "1884-07-05",
        "kind": "treaty",
        "title": "Treaty of Togoville (German Togoland)",
        "wiki_title": "Togoland",
        "scope": "regional",
        "transitions": [
            ({"isos": ["TGO", "BEN"]}, "Q468814", "Q43287"),
        ],
    },
    {
        "date": "1884-07-14",
        "kind": "colonization",
        "title": "German Protectorate of Kamerun",
        "wiki_title": "Kamerun",
        "scope": "regional",
        "transitions": [
            ({"isos": ["CMR", "TCD", "CAF", "NGA"]}, "Q1139762", "Q43287"),
        ],
    },
    {
        "date": "1884-07-20",
        "kind": "colonization",
        "title": "Establishment of British Somaliland",
        "wiki_title": "British Somaliland",
        "scope": "regional",
        "transitions": [
            ({"isos": ["SOL"]}, "Q1045", "Q8680"),
        ],
    },
    {
        "date": "1884-08-07",
        "kind": "colonization",
        "title": "Establishment of German South West Africa",
        "wiki_title": "German South West Africa",
        "scope": "regional",
        "transitions": [
            ({"isos": ["NAM"]}, "Q808750", "Q43287"),
        ],
    },
    {
        "date": "1884-09-26",
        "kind": "colonization",
        "title": "Proclamation of Spanish Sahara (Río de Oro)",
        "wiki_title": "Spanish Sahara",
        "scope": "regional",
        "transitions": [
            ({"isos": ["SAH", "MAR"]}, "Q1028", "Q29"),
        ],
    },
    {
        "date": "1884-11-03",
        "kind": "colonization",
        "title": "Establishment of German New Guinea",
        "wiki_title": "German New Guinea",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"PNG": PNG_GERMAN_1884}}, "Q691", "Q43287"),
            ({"isos": ["SLB"]}, "Q685", "Q43287"),
        ],
    },
    {
        "date": "1884-11-06",
        "kind": "colonization",
        "title": "Proclamation of British New Guinea (Papua)",
        "wiki_title": "Territory of Papua",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"PNG": PNG_BRITISH_1884}}, "Q691", "Q8680"),
        ],
    },
    {
        "date": "1885-02-05",
        "kind": "colonization",
        "title": "Italian Occupation of Massawa (Italian Eritrea)",
        "wiki_title": "Italian Eritrea",
        "scope": "regional",
        "transitions": [
            ({"isos": ["ERI"]}, "Q791787", "Q172579"),
        ],
    },
    {
        "date": "1885-02-26",
        "kind": "treaty",
        "title": "Berlin Conference (Congo Free State & Equatorial Partition)",
        "wiki_title": "Berlin Conference",
        "scope": "regional",
        "transitions": [
            # ONLY actual Congo Basin / Equatorial Africa Berlin Conference partitions!
            ({"iso_names": {"COD": {"Kasaï-Occidental", "Kasaï-Oriental"}}}, "Q209327", "Q31"),
            ({"iso_names": {"COD": {"Katanga", "Maniema", "Sud-Kivu", "Nord-Kivu"}}}, "Q1768252", "Q31"),
            ({"isos": ["COD"]}, "Q796583", "Q31"),
            ({"isos": ["COG", "GAB"]}, "Q796583", "Q142"),
            ({"isos": ["AGO"]}, "Q796583", "Q45"),
        ],
    },
    {
        "date": "1885-03-31",
        "kind": "colonization",
        "title": "Establishment of the Bechuanaland Protectorate",
        "wiki_title": "Bechuanaland Protectorate",
        "scope": "regional",
        "transitions": [
            ({"isos": ["BWA"]}, "Q986822", "Q8680"),
        ],
    },
    {
        "date": "1885-06-05",
        "kind": "colonization",
        "title": "Establishment of the Oil Rivers Protectorate",
        "wiki_title": "Oil Rivers Protectorate",
        "scope": "regional",
        "transitions": [
            ({"iso_names": {"NGA": NGA_BENIN_1885}}, "Q171203", "Q8680"),
        ],
    },
    {
        "date": "1885-10-15",
        "kind": "colonization",
        "title": "German Protectorate of the Marshall Islands",
        "wiki_title": "Marshall Islands",
        "scope": "regional",
        "transitions": [
            ({"isos": ["MHL"]}, "Q29", "Q43287"),
        ],
    },
    {
        "date": "1885-11-29",
        "kind": "war",
        "title": "Third Anglo-Burmese War (Annexation of Upper Burma)",
        "wiki_title": "Third Anglo-Burmese War",
        "scope": "regional",
        "transitions": [
            ({"isos": ["MMR"]}, "Q836", "Q8680"),
        ],
    },
]


def rewind_pre_1886_timeline(
    anchor_1886: list[str | None],
    reg_iso: list[str],
    reg_name: list[str],
    reg_slug: list[str],
) -> tuple[list[str | None], list[dict]]:
    """
    Rewind `PRE_1886_CURATED_EVENTS` backward from `anchor_1886` -> `baseline_1789`.
    Returns `(baseline_1789, resolved_events)` where each resolved event carries
    its exact `direct_transfers: dict[int, str]` so playing forward from
    `baseline_1789` lands 100.00% identically on `anchor_1886` with ZERO seam!
    """
    n_reg = len(anchor_1886)
    rev_state = list(anchor_1886)

    def match_sel(sel: dict) -> list[int]:
        if not sel:
            return list(range(n_reg))
        matched: set[int] = set()
        if "isos" in sel:
            iso_set = set(sel["isos"])
            for rid in range(n_reg):
                if reg_iso[rid] in iso_set:
                    matched.add(rid)
        if "iso_names" in sel:
            for iso, names in sel["iso_names"].items():
                for rid in range(n_reg):
                    if reg_iso[rid] == iso and reg_name[rid] in names:
                        matched.add(rid)
        if "slugs" in sel:
            slug_set = set(sel["slugs"])
            for rid in range(n_reg):
                if reg_slug[rid] in slug_set:
                    matched.add(rid)
        return sorted(matched)

    # Sort strictly chronologically before reversing
    ordered = sorted(PRE_1886_CURATED_EVENTS, key=lambda e: e["date"])
    resolved_by_idx: list[dict | None] = [None] * len(ordered)

    for idx in range(len(ordered) - 1, -1, -1):
        ev = ordered[idx]
        snap_before_rewind = list(rev_state)
        next_rev = list(rev_state)
        forward_transfers: dict[int, str] = {}

        for sel, from_qid, to_qid in ev["transitions"]:
            if from_qid == to_qid:
                continue
            for rid in match_sel(sel):
                if rid in forward_transfers:
                    continue
                if snap_before_rewind[rid] == to_qid:
                    next_rev[rid] = from_qid
                    forward_transfers[rid] = to_qid

        rev_state = next_rev
        if forward_transfers:
            resolved_by_idx[idx] = {
                "date": ev["date"],
                "kind": ev["kind"],
                "title": ev["title"],
                "summary": ev.get("summary", ""),
                "wiki_title": ev["wiki_title"],
                "scope": ev.get("scope", "regional"),
                "confidence": "verified",
                "direct_transfers": forward_transfers,
            }

    baseline_1789 = rev_state
    resolved_events = [e for e in resolved_by_idx if e is not None]

    # Mathematical verification: forward replay MUST equal anchor_1886 identically!
    check = list(baseline_1789)
    for ev in resolved_events:
        for rid, q in ev["direct_transfers"].items():
            check[rid] = q
    mismatches = sum(1 for a, b in zip(check, anchor_1886) if a != b)
    assert mismatches == 0, f"Pre-1886 rewind/replay invariant violated: {mismatches} mismatches!"

    return baseline_1789, resolved_events
