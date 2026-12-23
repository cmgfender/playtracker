/**
 * Whose data a self-hosted server holds: { who, fresh }. A server set up again starts its ids over, so
 * its game 12 is not the old game 12; it shows in when your user there was made (born). fresh is true only
 * when that is known to differ: an answer without a readable date says nothing.
 */
export function serverUser(before, id, born) {
  const [wasId, wasBorn = ''] = String(before || '').split(':');
  const same = !before || wasId === String(id);
  return { who: `${id}:${born ?? (same ? wasBorn : '')}`, fresh: !same || !!(wasBorn && born && wasBorn !== String(born)) };
}
