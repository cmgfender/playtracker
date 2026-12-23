import { ProviderError } from './http.js';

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

/**
 * Someone else's data under the same account is kept apart from what was here: their games' ids start with
 * a number of their own (state.epoch). Going back to a person read before finds their number again.
 */
export function newPerson(state, before, who) {
  const epochs = { ...state.epochs, [before]: state.epoch || 0 };
  state.epoch = epochs[who] ?? Math.max(...Object.values(epochs)) + 1;
  state.epochs = { ...epochs, [who]: state.epoch };
}

/** The part of an account's state that says whose it is: it outlives a changed name, key or password. */
export function identityOf(provider, state) {
  const out = {};
  for (const k of ['epoch', 'epochs', ...(provider?.identity || [])]) if (state?.[k] !== undefined) out[k] = state[k];
  return out;
}

/** For an account whose total is one figure: another player's would be taken for play. */
export const otherPlayer = (site, field) => new ProviderError(`That is another player’s ${site} account. Connect it as a new account so the two stay separate, or put the old one back here. Your saved time is unchanged.`, { field });
