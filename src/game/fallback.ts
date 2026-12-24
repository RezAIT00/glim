// Stand-in route for the grey city, used only while public/level/route.json does not exist. Owner: game.
export const FALLBACK_ROUTE = {
  version: 1, start: { pos: [-62, 0.05, 236], yaw: 0 },
  beacons: [
    { name: 'Love Lane', pos: [-64.4, 0.05, 214], opening: true, par: 5 },
    { name: 'Hicks Street', pos: [-30, 0.15, 200.6], opening: true, par: 7 },
    { name: 'First Roof', pos: [-14.5, 14.4, 191], opening: true, par: 9, respawn: { pos: [-15.5, 14.45, 188], yaw: -1.57 } },
    { name: 'Hicks Row', pos: [30, 13.4, 185.5], par: 9 },
    { name: 'Garden Side', pos: [73.5, 13.25, 141.5], par: 16 },
    { name: 'Willow Street', pos: [10, 0.15, 134.2], par: 12 },
    { name: 'Carriage House', pos: [-34, 8.35, 84], par: 16 },
    { name: 'Columbia Heights', pos: [14, 0.15, 56.6], par: 11 },
    { name: 'White House', pos: [52, 13, 37], par: 12 },
    { name: 'The Great Lamp', pos: [44, 0.15, 1.6], kind: 'great', par: 9 },
  ],
  hints: [
    { id: 'run', pos: [-62, 0, 236], radius: 6 }, { id: 'jump', pos: [-50, 0, 204], radius: 14 }, { id: 'leap', pos: [-22, 0, 202], radius: 12 },
  ],
};
/** Test fireflies near the stand-in route. */
export const FALLBACK_FIREFLIES = { version: 1, fireflies: [
  { id: 't01', pos: [-62, 1.3, 225], name: 'Love Lane' }, { id: 't02', pos: [-7, 18.2, 185], name: 'Hicks Row' }, { id: 't03', pos: [70, 1.3, 128], name: 'Willow Street' }, { id: 't04', pos: [20, 1.4, 5], name: 'Promenade' },
] };
