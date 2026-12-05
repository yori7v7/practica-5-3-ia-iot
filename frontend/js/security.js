import { DEMO } from './config.js';

export function eligibleForRemote(code, source, lab) {
  return source === 'voice' && code !== DEMO && lab.gates().operate && Boolean(lab.resolve(code));
}
