/* Classic US board data. Loaded by both the Node server and the browser. */
(function (root) {
  'use strict';
  const prop = (n, g, p, r, h) => ({ t: 'prop', n, g, p, r, h });
  const rail = n => ({ t: 'rail', n, p: 200 });
  const util = (n, k) => ({ t: 'util', n, p: 150, k });

  const TILES = [
    { t: 'go', n: 'GO' },
    prop('Mediterranean Avenue', 0, 60, [2, 10, 30, 90, 160, 250], 50),
    { t: 'chest', n: 'Community Chest' },
    prop('Baltic Avenue', 0, 60, [4, 20, 60, 180, 320, 450], 50),
    { t: 'tax', n: 'Income Tax', p: 200 },
    rail('Reading Railroad'),
    prop('Oriental Avenue', 1, 100, [6, 30, 90, 270, 400, 550], 50),
    { t: 'chance', n: 'Chance' },
    prop('Vermont Avenue', 1, 100, [6, 30, 90, 270, 400, 550], 50),
    prop('Connecticut Avenue', 1, 120, [8, 40, 100, 300, 450, 600], 50),
    { t: 'jail', n: 'Jail' },
    prop('St. Charles Place', 2, 140, [10, 50, 150, 450, 625, 750], 100),
    util('Electric Company', 'bulb'),
    prop('States Avenue', 2, 140, [10, 50, 150, 450, 625, 750], 100),
    prop('Virginia Avenue', 2, 160, [12, 60, 180, 500, 700, 900], 100),
    rail('Pennsylvania Railroad'),
    prop('St. James Place', 3, 180, [14, 70, 200, 550, 750, 950], 100),
    { t: 'chest', n: 'Community Chest' },
    prop('Tennessee Avenue', 3, 180, [14, 70, 200, 550, 750, 950], 100),
    prop('New York Avenue', 3, 200, [16, 80, 220, 600, 800, 1000], 100),
    { t: 'park', n: 'Free Parking' },
    prop('Kentucky Avenue', 4, 220, [18, 90, 250, 700, 875, 1050], 150),
    { t: 'chance', n: 'Chance' },
    prop('Indiana Avenue', 4, 220, [18, 90, 250, 700, 875, 1050], 150),
    prop('Illinois Avenue', 4, 240, [20, 100, 300, 750, 925, 1100], 150),
    rail('B. & O. Railroad'),
    prop('Atlantic Avenue', 5, 260, [22, 110, 330, 800, 975, 1150], 150),
    prop('Ventnor Avenue', 5, 260, [22, 110, 330, 800, 975, 1150], 150),
    util('Water Works', 'drop'),
    prop('Marvin Gardens', 5, 280, [24, 120, 360, 850, 1025, 1200], 150),
    { t: 'gojail', n: 'Go To Jail' },
    prop('Pacific Avenue', 6, 300, [26, 130, 390, 900, 1100, 1275], 200),
    prop('North Carolina Avenue', 6, 300, [26, 130, 390, 900, 1100, 1275], 200),
    { t: 'chest', n: 'Community Chest' },
    prop('Pennsylvania Avenue', 6, 320, [28, 150, 450, 1000, 1200, 1400], 200),
    rail('Short Line'),
    { t: 'chance', n: 'Chance' },
    prop('Park Place', 7, 350, [35, 175, 500, 1100, 1300, 1500], 200),
    { t: 'tax', n: 'Luxury Tax', p: 100 },
    prop('Boardwalk', 7, 400, [50, 200, 600, 1400, 1700, 2000], 200)
  ];

  const GROUP_TILES = [[], [], [], [], [], [], [], []];
  TILES.forEach((t, i) => { if (t.t === 'prop') GROUP_TILES[t.g].push(i); });
  const RAILS = [5, 15, 25, 35];
  const UTILS = [12, 28];
  const GROUP_COLORS = ['#955436', '#aae0fa', '#d93a96', '#f7941d', '#ed1b24', '#fef200', '#1fb25a', '#0072bb'];
  const PLAYER_COLORS = ['#ff4d6d', '#2ee6a6', '#ffb020', '#4aa3ff', '#b57bff', '#ff7a3d', '#37d4e0', '#c7d62a'];

  const api = { TILES, GROUP_TILES, RAILS, UTILS, GROUP_COLORS, PLAYER_COLORS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BOARD = api;
})(typeof window !== 'undefined' ? window : globalThis);
