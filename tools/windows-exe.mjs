// Marks a Windows program as one without a console, so starting the agent opens only its
// page and not a black window next to it. Output still reaches whoever pipes it.

import { readFileSync, writeFileSync } from 'node:fs';

const GUI = 2;
const CONSOLE = 3;

/** The program's bytes with the subsystem changed. Nothing moves, so pkg's payload stays valid. */
export function withoutConsole(bytes) {
  const pe = bytes.length > 0x40 ? bytes.readUInt32LE(0x3c) : 0;
  if (bytes.toString('latin1', 0, 2) !== 'MZ' || bytes.toString('latin1', pe, pe + 4) !== 'PE\0\0') {
    throw new Error('Not a Windows program.');
  }
  const at = pe + 4 + 20 + 68; // signature, COFF header, then Subsystem in the optional header
  const subsystem = bytes.readUInt16LE(at);
  if (subsystem !== CONSOLE && subsystem !== GUI) throw new Error(`Unexpected subsystem ${subsystem}.`);
  const changed = Buffer.from(bytes);
  changed.writeUInt16LE(GUI, at);
  return changed;
}

export function hideConsole(file) {
  writeFileSync(file, withoutConsole(readFileSync(file)));
}
