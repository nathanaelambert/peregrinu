export const EXPLORER_NICKNAMES: readonly string[] = [
  "Ibn Battuta",
  "Zheng He",
  "Jeanne Baret",
  "Gerardus Mercator",
  "Nellie Bly",
  "Al-Idrisi",
  "Xuanzang",
  "Ida Pfeiffer",
  "Vasco da Gama",
  "Roald Amundsen",
  "Freya Stark",
  "A. von Humboldt",
  "Piri Reis",
  "Sacagawea",
  "Abel Tasman",
  "Mary Kingsley",
  "Pytheas",
  "Amerigo Vespucci",
  "Isabella Bird",
  "James Cook",
  "Louise Arner Boyd",
  "Vitus Bering",
  "Zheng Yi Sao",
  "Matthew Henson",
  "Anita Conti",
  "Ferdinand Magellan",
  "Fridtjof Nansen",
  "Maria Sibylla Merian",
  "Giovanni da Verrazzano",
  "Ernest Shackleton",
  "Valentina Tereshkova",
  "Evliya Celebi",
];

export function pickRandomNickname(excludeNames?: Iterable<string>): string {
  const taken = new Set(
    Array.from(excludeNames ?? [], (n) => n.trim().toLowerCase()).filter(Boolean)
  );
  const candidates = EXPLORER_NICKNAMES.filter(
    (n) => !taken.has(n.toLowerCase())
  );
  const pool = candidates.length > 0 ? candidates : EXPLORER_NICKNAMES;
  return pool[Math.floor(Math.random() * pool.length)];
}
