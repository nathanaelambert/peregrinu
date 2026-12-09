/**
 * Fixed, globally unique country color map (all 189 historical polities).
 * - Every kingdomId always maps to the exact same color across every game.
 * - Diversified across hue, saturation, and lightness tiers so no two
 *   countries share the same color and bordering neighbors strongly contrast.
 */
export const COUNTRY_COLORS: Record<string, string> = {
  "2": "#5286a8", // United States
  "20": "#d66b74", // Canada
  "31": "#e8546b", // Bahamas
  "40": "#6ddb24", // Cuba
  "41": "#db2486", // Haiti
  "42": "#83e854", // Dominican Republic
  "51": "#e88854", // Jamaica
  "52": "#5b259d", // Trinidad and Tobago
  "53": "#353c82", // Barbados
  "70": "#6aa876", // Mexico
  "80": "#db2455", // Belize
  "90": "#bf7cde", // Guatemala
  "91": "#37259d", // Honduras
  "92": "#db246d", // El Salvador
  "93": "#db8624", // Nicaragua
  "94": "#256d9d", // Costa Rica
  "95": "#d5c190", // Panama
  "100": "#db249e", // Colombia
  "101": "#d5cd90", // Venezuela
  "110": "#8854e8", // Guyana
  "115": "#e8a154", // Surinam
  "130": "#5754e8", // Ecuador
  "135": "#90d1d5", // Peru
  "140": "#379458", // Brazil
  "145": "#b7db24", // Bolivia
  "150": "#4e3582", // Paraguay
  "155": "#49259d", // Chile
  "160": "#6ea0d4", // Argentina
  "165": "#bbcb52", // Uruguay
  "200": "#c4454d", // British Empire
  "205": "#90d5c1", // Ireland
  "210": "#e37b2e", // Netherlands
  "211": "#b8a64d", // Belgium
  "212": "#54e888", // Luxembourg
  "220": "#3b6ea8", // France
  "225": "#db3c24", // Switzerland
  "230": "#de9f4e", // Spain
  "235": "#2f7d60", // Portugal
  "255": "#7c5c8f", // German Reich / Germany
  "260": "#8624db", // West Germany
  "265": "#24db9e", // East Germany
  "290": "#c95377", // Poland
  "300": "#c9b547", // Austria-Hungary
  "305": "#54e5e8", // Austria
  "310": "#2424db", // Hungary
  "315": "#dbcf24", // Czechoslovakia
  "316": "#9490d5", // Czech Republic
  "317": "#cbcb52", // Slovakia
  "325": "#74a852", // Italy
  "338": "#de7cc3", // Malta
  "339": "#cd90d5", // Albania
  "340": "#db24cf", // Serbia
  "341": "#25259d", // Montenegro
  "343": "#54e857", // Macedonia
  "344": "#d6de7c", // Croatia
  "345": "#db2424", // Yugoslavia / Serbia
  "346": "#24b7db", // Bosnia-Herzegovina
  "347": "#cfdb24", // Kosovo
  "349": "#db243c", // Slovenia
  "350": "#4598c4", // Greece
  "352": "#90d5b6", // Cyprus
  "355": "#d590d1", // Bulgaria
  "359": "#e854b4", // Moldova
  "360": "#24db24", // Romania
  "365": "#488052", // Russian Empire / USSR / Russia
  "366": "#e854cd", // Estonia
  "367": "#d1d590", // Latvia
  "368": "#24db6d", // Lithuania
  "369": "#24cfdb", // Ukraine
  "370": "#6d24db", // Belarus
  "371": "#9edb24", // Armenia
  "372": "#52cbcb", // Georgia
  "373": "#6f54e8", // Azerbaijan
  "375": "#c3de7c", // Finland
  "380": "#4689bd", // Sweden
  "385": "#db5524", // Norway
  "390": "#b4e854", // Denmark
  "395": "#e8549c", // Iceland
  "402": "#9e6661", // Cape Verde
  "404": "#9d5525", // Guinea-Bissau
  "411": "#cbab52", // Equatorial Guinea
  "420": "#a154e8", // Gambia
  "432": "#3cdb24", // Mali
  "433": "#54e8b9", // Senegal
  "434": "#24dbcf", // Benin
  "435": "#9d3125", // Mauritania
  "436": "#afd590", // Niger
  "437": "#24dbb7", // Cote D'Ivoire
  "438": "#ded37c", // Guinea
  "439": "#b954e8", // Burkina Faso
  "450": "#679d25", // Liberia
  "451": "#5483e8", // Sierra Leone
  "452": "#9d2561", // Ghana
  "461": "#db9e24", // Togo
  "471": "#24db55", // Cameroon
  "475": "#355b82", // Nigeria
  "481": "#9d253d", // Gabon
  "482": "#e8b954", // Central African Republic
  "483": "#54b4e8", // Chad
  "484": "#d254e8", // Congo
  "490": "#7cded3", // Congo, Democratic Republic of
  "500": "#dbb724", // Uganda
  "501": "#d590c6", // Kenya
  "510": "#5524db", // Tanzania
  "511": "#439d25", // Zanzibar
  "516": "#e86f54", // Burundi
  "517": "#259d4f", // Rwanda
  "520": "#559d25", // Somalia
  "522": "#c07bc1", // Djibouti
  "530": "#54e8d2", // Ethiopia
  "531": "#246ddb", // Eritrea
  "540": "#2455db", // Angola
  "541": "#824e35", // Mozambique
  "551": "#55db24", // Zambia
  "552": "#54cde8", // Zimbabwe
  "553": "#debf7c", // Malawi
  "560": "#e5e854", // South Africa
  "563": "#abcb52", // Transvaal
  "564": "#52bbcb", // Orange Free State
  "565": "#823e35", // Namibia
  "570": "#6d259d", // Lesotho
  "571": "#d590bb", // Botswana
  "572": "#ac7cde", // Swaziland
  "580": "#c6d590", // Madagascar
  "581": "#7f259d", // Comoros
  "590": "#91c17b", // Mauritius
  "600": "#90d5cd", // Morocco
  "615": "#243cdb", // Algeria
  "616": "#e85754", // Tunisia
  "620": "#b724db", // Libya
  "625": "#24db3c", // Sudan
  "626": "#82354b", // South Sudan
  "630": "#4fa394", // Persia / Iran
  "640": "#cc6a45", // Ottoman Empire / Turkey
  "645": "#cde854", // Iraq
  "651": "#c9a663", // Egypt
  "652": "#7cafde", // Syria
  "660": "#9ce854", // Lebanon
  "663": "#25499d", // Jordan
  "666": "#319d25", // Israel
  "670": "#e854e5", // Saudi Arabia
  "678": "#e8d254", // Yemen
  "680": "#9d254f", // Yemen, People's Republic of
  "690": "#82353c", // Kuwait
  "692": "#3e3582", // Bahrain
  "694": "#86db24", // Qatar
  "696": "#9d4325", // United Arab Emirates
  "698": "#25379d", // Oman
  "700": "#d37cde", // Afghanistan
  "701": "#cbbb52", // Turkmenistan
  "702": "#7cdeac", // Tajikistan
  "703": "#546be8", // Kyrgyz Republic
  "704": "#9d252b", // Uzbekistan
  "705": "#db24b7", // Kazakhstan
  "710": "#d49a3a", // China
  "711": "#7cd6de", // Tibet
  "712": "#90c6d5", // Mongolia
  "713": "#549ce8", // Taiwan
  "730": "#90bbd5", // Korea
  "731": "#7cdebf", // North Korea
  "732": "#cb52cb", // South Korea
  "740": "#a83238", // Japanese Empire / Japan
  "750": "#e07d3c", // India
  "760": "#259d2b", // Bhutan
  "770": "#3c24db", // Pakistan
  "771": "#249edb", // Bangladesh
  "775": "#9d2573", // Myanmar
  "780": "#255b9d", // Sri Lanka
  "790": "#de7cd6", // Nepal
  "800": "#54e86f", // Siam / Thailand
  "811": "#db6d24", // Cambodia
  "812": "#9098d5", // Laos
  "815": "#c190d5", // Vietnam
  "816": "#91259d", // Vietnam
  "817": "#3c8235", // Vietnam, Republic of
  "820": "#2486db", // Malaysia
  "830": "#9d9d25", // Singapore
  "835": "#9d8b25", // Brunei
  "840": "#35823e", // Philippines
  "850": "#9e24db", // Indonesia
  "860": "#54e8a1", // East Timor
  "900": "#c78048", // Australia
  "910": "#24db86", // Papua New Guinea
  "920": "#259d3d", // New Zealand
  "940": "#525acb", // Solomon Islands
  "950": "#cf24db", // Fiji
  "220_VICHY": "#7cc3de", // Vichy France
  "INT_291": "#bbd590", // Danzig
  "INT_851": "#52cbbb", // West Irian
};

/**
 * Returns the fixed deterministic hex color for a kingdomId.
 */
export function getCountryColor(kingdomId: string, fallback = "#b88456"): string {
  return COUNTRY_COLORS[kingdomId] ?? fallback;
}
