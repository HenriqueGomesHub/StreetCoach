/** Maps can only swap panoramas in place from Street View, so a session opens on this one first: a valley in the Bernese Highlands, which is also what the home screen floats over. */
export const HOME = ['MkqdX3yfth2EfczzFzZi9w', 46.5283701, 7.6735572];
export const HOME_LOOK = { heading: 174, pitch: 8, fov: 75 };
export const ENTRY =
  `https://www.google.com/maps/@${HOME[1]},${HOME[2]},3a,${HOME_LOOK.fov}y,${HOME_LOOK.heading}h,${90 + HOME_LOOK.pitch}t/data=!3m6!1e1!3m4!1s${HOME[0]}!2e0!7i13312!8i6656?hl=en#street-coach`;
