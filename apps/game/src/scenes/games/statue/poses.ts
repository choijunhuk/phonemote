import { makePose, type Pose } from '../brawl/view/poses.js';

/** What a toy does with itself when the caller looks: caught mid-silliness. */
export const SILLY: readonly Pose[] = [
  // Flamingo.
  makePose({ turn: -40, armL: [10, 92], armR: [10, 92], legR: [78, 6], shinR: [-112], head: [-6] }),
  // Flying.
  makePose({ turn: -20, hips: [18], spine: [22], head: [-30], armL: [168, 14], armR: [-50, 24], legL: [8], legR: [-62], shinR: [-8] }),
  // Disco.
  makePose({ turn: -56, spine: [-6], head: [-8, 0, -20], armR: [20, 142], armL: [20, 30], foreL: [96], legL: [6, 22], legR: [-6, 8] }),
  // The thinker, on one side.
  makePose({ turn: -64, spine: [26], head: [12], armR: [50, 10], foreR: [128], armL: [40, 26], foreL: [70], legL: [60], shinL: [-84], legR: [-16], shinR: [-30] }),
  // Muscles.
  makePose({ turn: -86, spine: [-10], armL: [8, 90], armR: [8, 90], foreL: [118], foreR: [118], legL: [8, 24], legR: [-8, 24] }),
  // Tiptoe thief.
  makePose({ turn: -44, spine: [20], head: [-22, 0, -30], armL: [92, 20], armR: [92, 20], foreL: [50], foreR: [50], legL: [70], shinL: [-96], legR: [-20] }),
];

export const SLUMPED = makePose({ hips: [10], spine: [30], head: [30], armL: [4, 12], armR: [4, 12], legL: [70, 14], legR: [62, 14], shinL: [-100], shinR: [-94] });
