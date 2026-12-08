# Peregrinu

**Peregrinu** is a multiplayer, real-time 3D historical border & migration strategy game played on an interactive globe (1886–2019, discretized to 1/4-year seasonal steps).

## Gameplay
- **Goal**: Immigrate as efficiently as possible from a starting city and historical year/season to a destination city across **3 rounds** (lowest total score wins).
- **Border Confinement & Settlement**: Movement on land is strictly confined within the borders of your current kingdom/empire. To cross borders, **settle in a city and let historical seasons/years pass** until wars, treaties, or independence redraw borders around you.
- **Land & Sea Navigation**: Steer with **Arrow Keys / WASD** (or the automatic **touch joystick** on mobile). Reaching a **portuar city** opens a pop-up to switch between overland travel and maritime navigation, highlighting all portuar cities currently controlled by your kingdom.
- **Game Modes**:
  - **Efficient** *(5 min/round, Undo enabled)*: `1 travel year = 1,000 pts`, `1,000 km land = 1,000 pts`, `10,000 km sea = 1,000 pts`.
  - **Quick** *(2 min/round, No Undo)*: Same scoring rubric, permanent decisions.
  - **Adventurer** *(2 min/round, No Undo)*: Mountains and harsh terrain cost up to `3.5x` points on land; sea movement is costly unless riding dominant ocean currents.
- **Multiplayer & End-of-Round Cinematic**: Host rooms for up to **20 players** via a 6-letter invite code (or shareable `?room=CODE` link). Movements are hidden during rounds; each round concludes with an animated **Best Path Cinematic** followed by clickable 3D lines for every player's journey on the globe.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser (open multiple tabs to test multiplayer rooms locally).

### Rebuilding Historical Datasets (Optional)
Pre-built compact historical datasets (`public/data/`) are already included. To re-fetch and rebuild from ETH Zurich CShapes 2.0, `historicborders.app` (`aourednik/historical-basemaps`), and Natural Earth:

```bash
npm run build:data
```

## Deploying to Vercel (Hobby Account)
1. Push this repository to GitHub/GitLab/Bitbucket and import it into [Vercel](https://vercel.com), or run `npx vercel`.
2. Zero environment variables are required out of the box (API routes are pinned to `iad1` Fluid Compute). Optionally, attach a free Upstash/Vercel KV store (`KV_REST_API_URL` and `KV_REST_API_TOKEN`) for multi-instance persistence.
