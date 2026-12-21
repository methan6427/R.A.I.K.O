// The agent binaries build.mjs can produce. pkg packs the bundled agent with a
// Node runtime for the target, so the PC needs no Node install.

export const TARGETS = {
  windows: { pkg: 'node20-win-x64', file: 'raiko-agent.exe' },
  linux: { pkg: 'node20-linux-x64', file: 'raiko-agent-linux' },
};

/** `node build.mjs --target linux` -> 'linux'; no flag -> 'windows'. */
export function targetFromArgs(argv) {
  const i = argv.indexOf('--target');
  const name = i >= 0 ? argv[i + 1] : 'windows';
  if (!Object.hasOwn(TARGETS, name)) {
    throw new Error(`Unknown target "${name}". Use one of: ${Object.keys(TARGETS).join(', ')}.`);
  }
  return name;
}

/**
 * pkg's arguments. pkg compiles the code to V8 bytecode by running the target's
 * Node, which only works on that OS; built elsewhere, the source is packed as is.
 */
export function pkgArgs(name, bundle, output, hostPlatform = process.platform) {
  const target = TARGETS[name];
  const native = (name === 'windows') === (hostPlatform === 'win32');
  const args = [bundle, '--target', target.pkg, '--output', output];
  if (!native) args.push('--no-bytecode', '--public-packages', '*', '--public');
  return args;
}
