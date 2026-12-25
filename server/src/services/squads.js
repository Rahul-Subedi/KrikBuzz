export const SQUADS = {
  IND: {
    name: 'India',
    playingXI: [
      'R. Sharma',
      'S. Gill',
      'V. Kohli',
      'S. Yadav',
      'K. Rahul',
      'H. Pandya',
      'R. Jadeja',
      'K. Yadav',
      'J. Bumrah',
      'M. Siraj',
      'A. Singh',
    ],
    bench: ['R. Pant', 'S. Samson', 'A. Patel', 'M. Shami'],
  },
  AUS: {
    name: 'Australia',
    playingXI: [
      'D. Warner',
      'T. Head',
      'M. Marsh',
      'S. Smith',
      'G. Maxwell',
      'M. Stoinis',
      'J. Inglis',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
    ],
    bench: ['C. Green', 'T. David', 'N. Ellis', 'M. Wade'],
  },
};

export function getPlayingXI(team) {
  return SQUADS[team]?.playingXI || SQUADS.IND.playingXI;
}

export function getBowlers(team) {
  // Primary 5 bowlers from the tail/all-rounders
  const xi = getPlayingXI(team);
  if (team === 'IND') return ['J. Bumrah', 'M. Siraj', 'A. Singh', 'H. Pandya', 'K. Yadav'];
  if (team === 'AUS') return ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'];
  return xi.slice(6, 11);
}
