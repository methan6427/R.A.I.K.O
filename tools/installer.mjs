// Puts what `npm run bundle` and `flutter build windows` made into installers.
//
//   npm run installer           Windows agent  -> dist/raiko-agent-setup-<version>.exe
//   npm run installer:desktop   desktop app    -> dist/raiko-desktop-setup-<version>.exe
//   npm run installer:linux     Linux agent    -> dist/raiko-agent-<version>.deb
//
// The Windows ones need Inno Setup 6 (https://jrsoftware.org/isdl.php).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TARGETS } from './agent-targets.mjs';
import { agentDeb } from './linux-package.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, 'dist');
const { version } = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8'));

function innoSetup() {
  const places = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')];
  const found = places.filter(Boolean).map((place) => join(place, 'Inno Setup 6', 'ISCC.exe')).find(existsSync);
  if (!found) throw new Error('Inno Setup 6 is not installed. Get it from https://jrsoftware.org/isdl.php');
  return found;
}

const builders = {
  windows: () => execFileSync(innoSetup(), ['/Qp', join(HERE, 'raiko-agent-setup.iss')], { stdio: 'inherit' }),
  desktop: () => execFileSync(innoSetup(), ['/Qp', join(HERE, 'raiko-desktop-setup.iss')], { stdio: 'inherit' }),
  linux: () => {
    const file = join(DIST, `raiko-agent-${version}.deb`);
    writeFileSync(
      file,
      agentDeb({
        version,
        binary: readFileSync(join(DIST, TARGETS.linux.file)),
        icon: readFileSync(join(HERE, '../apps/mobile/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')),
        readme: readFileSync(join(HERE, 'README-AGENT.txt')),
      }),
    );
    console.log(`[installer] ${file}`);
  },
};

const what = process.argv[2] ?? 'windows';
if (!Object.hasOwn(builders, what)) {
  console.error(`Unknown installer "${what}". Use one of: ${Object.keys(builders).join(', ')}.`);
  process.exit(2);
}
builders[what]();
