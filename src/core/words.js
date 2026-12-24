// The sentences that describe a set. Kept apart from the maths and tested, so
// that the screen never says more than the numbers support.

const ordinals = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const word = (n) => ordinals[n] || String(n);

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function verdictText(set) {
  switch (set.verdict) {
    case 'on': return 'Nine on nine';
    case 'early': return set.elapsed === 0 ? 'Nine with no breath' : `Nine came on breath ${word(set.elapsed)}`;
    case 'late': return `Nine came on breath ${word(set.elapsed)}`;
    case 'lost': return 'You noticed you had lost count';
    default: return 'Not scored';
  }
}

/** `startedAt` lets the sentence say how far into the session a slip was. */
export function detailText(set, startedAt = null) {
  if (set.cut) return 'The session ended before the camera could confirm this set.';
  if (set.verdict === 'unscored') return 'The camera could not read your breathing for part of this set.';
  if (set.verdict === 'lost') return `Caught after ${plural(set.keyCount, 'key')}. Noticing is part of the exercise.`;
  if (set.verdict === 'on') {
    if (set.keyCount === 9 && !set.missed.length && !set.extra) return 'Every breath had its key.';
    if (set.missed.length) return `The count held, though breath ${word(set.missed[0])} had no key.`;
    return 'The count held, with an extra key along the way.';
  }
  const slip = set.firstSlip;
  const when = slip && startedAt !== null ? `, ${clock(slip.t - startedAt)} in` : '';
  if (slip?.kind === 'missed') return `Breath ${word(slip.breath)} went by without a key${when}.`;
  if (slip?.kind === 'extra') return `There was a key with no breath, around breath ${word(slip.breath)}${when}.`;
  return set.verdict === 'early'
    ? 'Every breath had a key, so the count itself jumped ahead.'
    : 'Every breath had a key, so the count ran past nine.';
}

export function clock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
