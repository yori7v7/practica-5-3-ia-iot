export const DEMO = 64;
export const COMMANDS = Object.freeze(Object.fromEntries([
  [0, 'DETENER', 'Detener', 'stop'], [1, 'AVANZAR', 'Avanzar', 'direction', '↑'],
  [2, 'RETROCEDER', 'Retroceder', 'direction', '↓'],
  [4, 'IZQUIERDA', 'Izquierda', 'direction', '←'],
  [5, 'AVANZAR_IZQUIERDA', 'Avanzar a la izquierda', 'direction', '↖', [1, 4]],
  [6, 'RETROCEDER_IZQUIERDA', 'Retroceder a la izquierda', 'direction', '↙', [2, 4]],
  [8, 'DERECHA', 'Derecha', 'direction', '→'],
  [9, 'AVANZAR_DERECHA', 'Avanzar a la derecha', 'direction', '↗', [1, 8]],
  [10, 'RETROCEDER_DERECHA', 'Retroceder a la derecha', 'direction', '↘', [2, 8]],
  [16, 'LUCES', 'Luces', 'discrete'], [32, 'VELOCIDAD', 'Velocidad', 'discrete'],
  [DEMO, 'DEMO_ORIGINAL', 'Demo original', 'discrete'], [128, 'CLAXON', 'Claxon', 'discrete'],
].map(([code, name, label, kind, arrow, requires = []]) =>
  [code, Object.freeze({ code, name, label, kind, arrow, requires: Object.freeze(requires) })])));

export const LOCAL_CODES = Object.freeze(Object.values(COMMANDS).map(command => command.code));

export const STOP = 0;
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
export const MAX_AUDIO_MS = 8000;
