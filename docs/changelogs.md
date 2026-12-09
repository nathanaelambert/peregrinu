## Future Updates
1. The client polls the room every 2s or so. This should be changed where the client establishes a websocket with the room instead.



## 2026 Dec 08 20:16 - Replay
1. ![missing trail](image-6.png). Sometimes the trail disapears from the the replay.
2. ![blocked boat](image-7.png). Sometimes the ship stays in one place during replay while it actually is supposed to be somewhere else. Thoroughly fix rendering during replay that no such weird actifacts happen. Make sure the trail appears correctly even though the globe might be rotating and the ship visibly moves faster. Also pay attention to the ship teleporting when in the 500km radius of the city and settling. This must be interpolated to smoothly move the boat to the city. And distance must be accounted.

## 2026 Dec 08 19:31 - Better Colors
1. Assign each country to one color, fix it in the code. This must be consistent from one game to another where the same country uses always the same color. Diversify colors by varying saturation so no two countries that exist at the same time are the same color. 
2. ![broken colors](image-5.png). Some countries look very bad at max zoom. The coastline and the country color should match, so I don't see the empty land underneath. This needs serious improvement. The smooth approximate shape is fine but needs to match. 
## 2026 Dec 08 17:04 - Adjusting Trail
1. ![trail](image-2.png) the trail looks weird at low speed and sharp angles. 
2. ![blocked coach](image-3.png). The coach can be blocked sometimes. The sail is not available and moving around does nothing. The coach is still close to the city as "wander" still shows the city in 3d. The coach should not be blocked. Reproduce the bug and diagnose the issue.
3. ![ship on land](image-4.png) sometimes during replay the ship goes on land. this is not supposed to happen. 
## 2026 Dec 08 16:00 - Visual Correction
1. Make sure the trailing dots appear underneath the ship/coach.
2. There is a navigation issue where going to the northpole is impossible. This should be accessible. Handle this with great so the camera doesn't spin around crazy while I am close to the pole.
3. The replay is unreadable. We need a pause (camera stops) to read the transitions at each city on the route. 
4. ![lines](image-1.png) the visual glitch with large country is partly fixed, but there is a weird shading issue with darker straight lines instead of a smooth curve.
5. The sea is ugly with this map style with lines and weird currents. Make it a uniform dark blue.
6. Change the trail when traveling at sea. Make it look like water that it being cut by a boat. and that creates a sort of "v" shape. Fade at the same speed as the trail on land. 
## 2026 Dec 08 01:50 - Visual Polish
1. The trail left behind must stay fixed on the map. A point in the trail is stamped on the map and fades out with time. Completely disapearing in 10s.
2. ![glitches](image.png) fix the visual glitch on large surfaces that appear to have lacerations. This is an issue with large countries and must be thoroughly investigated.
## 2026 Nov 24 22:00 - Navigation
1. Movement is not very smooth. Instead of having to use the keyboard I want a joystick that is at the bottom of the screen and supports 180 different headings. The arrow keys can be used to control the joystick by making the up key push the joystick and the left and right arrow change the heading.
2. Trace is ugly. Give up on the 3D tube line aspect. Instead make it 2D. Simple trail of dots. Make the dots smaller as they are further away from the player, eventually disapearing (after like 5000km).
3. When I am 350km from a city, still in the sea, and I click "wander" I don't want to see a coach in the water. When the button is clicked, move the boat very quickly to the exact coordinate of the city before turning into a coach. 
4. The 500km radius is a convenience but it should not be a full disk if the city is near a border. Right now there is a bug where I can visibly cross a border if I am less than 500km away from the city. The border must be shown within the already authorized region. You must compute the intersection of the disk and the country. (or the disk and the sea if I am in a boat).
5. The optimal path is cheating, it travels and sails in straight lines. Sailing in a straight line from Rijeka to Marseille cuts through italy. That's cheating. The optimal path must travel within the authorized shape. In general, for traveling, make the optimal path choose a slightly less optimal path that tries to stay as far as possible from the borders of the autorized shape (current country or sea), and tries to have a smooth curve. The path is not the absolute theoretical optimal but is pretty close and more natural. Implement a nice smooth pathifing algorithm for that. 
6. Add the option to repay my path even if incomplete. Move the "replay optimal" button to a "play" button in the button with the name and the score. Add the button for every player. When the replay is showing a path, show the chronicle of movements and settlements events on the globe. Make them appear from where the player is as floating white text that fades out with time.
7. Choices of colors are poor. Some neighbourghing countries have similar shades of grey. Slightly increase saturation. Use a wider palette of colors.
## 2026 Nov 24 19:10 - Exploration
1. The trail left must be much thinner than the 3D model, and scale with zoom. The 3D model can be a bit bigger. 
2. The coastlines much be way cleaner and the border of countries on the coasts must all align with the coast. Right now there are weird artifacts (See screenshots). Coast lines must be one curve. Add a little bit of generated foam along the coasts to clearly highlight the coasts. This must look smooth and not spiky or overlapping. (see screenshot).
3. Show 100km detection radius when the player is less than 500km from the city. Show the buttons as long as the player is in the 100km radius. And make the city a 3D object. If the player is close enough so that the two 3D shapes clip, hide the player (he is in the city) show him if he moves.
4. make cities and players and coutries clickable with the mouse, making them selected when clicked. Use the correct mouse tooltip when hovering.
5. The 3D of the terrain is broken where sometimes the coutry color clips with the terrain underneath causing weird artefacts. (see screenshot). The layer system for the map must be reworked.
## 2026 Nov 24 15:00 - Better Sea
The coastlines must be more defined. The game is very ugly when zoomed in. Also fix the map so the sea looks blue. Cities need to have a bigger detection radius, like 100km around a city counts as being in the city.
## 2026 Nov 24 13:10 - Detailed World Interactions
1. The 3D models need to be way smaller.
2. Cities names, countries border need to be redrawn at appropriate scale when zooming in.
3. Boat and coach speed needs to be greatly reduced.
4. accuracy of the map needs to be improved especially when zooming in. This is very important for things like the suez and panama canals.
5. Land and water must be properly define. Right now I am in a boat in the middle of yemen because you didn't find an administrative country in 1936. Empty areas are deserts but they dont suddently become navigable. 
6. The data is not very precise. I want you to use effective borders and not just treaties. For instance Paris should be under the german reich in 1941. I want you to use wikipedia to fetch events like wars and treaties that redefine borders. These events must be stored, and the link to wikipedia must be kept. Invasions and wars change coutries far more than treaties.
7. Do not show the start pin if the player is in the start city. 
8. Cities are ugly. I want 3 modes for cities: highlighted, hidden, selected. When hidden, don't show them on map. When highlighted, show them in 2D as a black dot and show their name in a scale appropriate to zoom level. When they are selected, move the camera to show the city. show a small 3D model of the city and open the city popup.
9. Same for countries, they have 3 modes: hidden, selected, highlighted. **Hidden** means they are not shown at all. When **selected**, the camera zooms in/out to show the whole country, and the coutry's cities are highlighted, the timeline shows all events where this country's border changed (and if the country started existing or disapeared). Other countries are highlighted. The info popup shows shows a brief overview of the country, with link to wikipedia. The popup also shows a list of cities. Clicking a city in the pop up selects that city (it does not trigger the player to navigate there). **Highlighted** countries are shown with their borders and name. Their cities are hidden.
10. The player can be either selected of highlighted. When **highlighted**, the player is shown as a 3D figure that depends on its state (wandering, sailing, settling) unless the player is settled in a selected city. In which case the city 3D object has smoke and is a placeholder for the player's 3D object. When the player is clicked it becomes selected. If the player is settled in a city and that city is selected, smoke comes out of that city and the player is considered selected and settled. When the player is **selected** camera zooms in on him. And buttons are shown around him. If the player is in the city, the buttons are shown around the city. The buttons are "wander", "sail" "settle". Clicking the wander button goes in **wander** mode, the camera zooms in on the country (only the current enclave: if the country has multiple parts around the world that are reachable by sea only, they are not highlighted). Other countries are hidden, the city is highlighted and the 3d model goes to coach. In wander mode, only the reachable cities within the country's border are highlighted. If the player moves with arrows, the buttons disappear until he reaches another city where they pop up again around the player. When clicking **sail**, the camera zooms out to the whole country (including overseas parts) all other countries are hidden and only the reachable (with access to the sea) cities within the country (oversea included) are highlighted. Until the player reaches another city where the buttons pop up around the player again. When clicking **settle** the player turns to a house, all cities are hidden and all countries are highlighted. Around the character, text show "settle until: {season}{year}", with button "+" and "-" and a "cancel" "confirm" option. If confirmed or canceled, the wander,sail, settle buttons reappear. If the player is in between cities (wandered or sails) or in between a settlement (clicked + but didn't confirm) and something else is clicked, the player goes in highlight mode but his current state is saved, so that clicking it again restores the state (part way through a settlement or movement).

## 2026 Nov 24 10:10 - Old Map
1.  The navigation on sea is broken, there are glitches that make the boat jitter and move back. 
2. runtime error: can't access property "lng", p0 is undefined at PeregrinuGame.useEffect.stepAnim (src/components/PeregrinuGame.tsx:408:27)
3. I want an option to scroll through the timeline and see the borders in the past or in the future. 
4. The visualization of the best path is broken and bugs before it ends.
5. I want to be able to click any city and view a popup of the city, its name and what land it belongs to. When a city is selected, highlight in the timeline when it changes country. 
6. The visual and feeling of the app needs to be completly reworked. Right now its modern, dark, color, round corner. It should feel old like paper, the style should follow classic maps. Cities should have names on the map. Cards should have sharp corners like papers, with a slightly yellowed tint. Be tasteful. Make pins and city highlight use actual pins, like 3D objects. Do not use emojis.
7. Rework the player to change 3D shape based on traveling on land (stagecoach, at sea (boat), settling (a house). Make the models more detailed, they are the main thing we see. Change a bit the camera angle so that they are not always seen from exactly uptop (ruining the 3D), give them wiggle room and make the globe rotate if they travel beyond a certain angle limit. 
8. Make The Chronicle of movements $ setlements interactive so each event can be clicked and it will put the globe and timeline in the correct state.
