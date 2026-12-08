# Peregrinu

## The Game
*23 Nov 2026*
Peregrinu is a multiplayer, real-time, online historical game. 
It is played on a map of the world showing historical borders. 
The goal of each round is to immigrate as efficiently as possible from a starting city on the globe and a given year to a destination city. 
Movement in space is confined within the borders of countries and kingdoms.
Players can settle in a city and let the years pass, allowing borders to be redrawn by political events. This is only effective mechanism to cross borders.
Players can navigate on land and on sea but can only settle on land. 
For each round players are scores according to 2 metrics: historical duration of the journey (years), distance traveled on earth and at sea (km). 

## Game Modes
### Efficient
The default game mode gives 5min for players to plan their journey. They can try different options, undo things. At the end of the timer, players are scored using the rubric:
- 1 travel year = 1000pts
- 1000km on land = 1000pts
- 10000km at sea = 1000pts
After 3 rounds, the player with the lowest score wins the game.
### Quick
Similar to the Efficient mode, except the timer lasts for 2min per rounds, there is no undo (movement or settlement).
### Adventurer
Like Quick but mountains and difficult terrain are more expensive in terms of points. Sea movements are more expensive unless they follow dominant ocean currents.

## FrontEnd + Controls
This is a web-based game. It shows the round globe of the earth in 3D and standard map manipulation options (zoom, pan). There is a timeline. Borders are shown. (like https://historicborders.app but a 3D earth instead of a flat map.)
settlers start in a city. When traveling, the settler can be moved with arrow keys (or a joystick if mobile is detected (this is a web-based game)), movements are restricted within borders. Visually, the globe rotates and the settler/ship is always centered. Cities reached are highlighted. When a portuar city is reached a pop-up asks to choose between moving on land or on water. When navigating, all the portuar cities of the current kingdom are highlighted as possible destinations. Cities have a color corresponding to their current kingdom. 

## Backend
The game is based on actual historical data. They must be fetched and downloaded from source like historicborders.app. Cities must be mapped accurately and respect which country they are part of. The smallest scale of time is 1/4 of a year (one season), quick wars must be discretized to fit this. If there is a choice for a city for a given season, diversity must be prioritized. (if country A takes over a region with city 1 for a month in September and then country B takes it back,. the city should belong to country B in summer, country A in fall, and country B in the next winter). Cities represented in the game should be chosen to be as detailed as necessary. This means that there must be a city for every region that changes kingdom at some point in time. Portuar cities must be prioritized over landlocked ones. Other cities must be added to cover large empty spaces left. 
### Round Generation
Generated rounds must be valid (there must exist a path in space time to connect the two cities starting from that date).

## Multiplayer
Players can join a game by connecting to the website and using a room invite code. Players can start new rooms to host a game. A room can have up to 20 players. When playing players all have the same starting and ending cities. They don't see other movements during rounds. At the end of each round there is a cinematic showing the best path. Then, all the players paths are displayed on the globe as lines that can be clicked to have info about time and distance and see which player did what. The best path has a different color and the player's own line has a different color as well.

## Deployment
I want to be able to deploy this game to my hobby vercel account and have my friends access a website from their browser. 

