// What the Linux agent's .deb holds: the agent, its menu entry and its icon. No settings,
// no token, and nothing that starts it by itself.

import { buildDeb } from './deb.mjs';

const MENU_ENTRY = `[Desktop Entry]
Type=Application
Name=RAIKO Agent
GenericName=Phone remote control
Comment=Lets your phone lock, sleep, restart and shut down this PC
Exec=/usr/bin/raiko-agent
Icon=raiko-agent
Terminal=false
Categories=Utility;
Keywords=phone;remote;lock;shutdown;
`;

// Removing the package stops the agent that runs. An update leaves it running until its next start.
const BEFORE_REMOVAL = `#!/bin/sh
set -e
if [ "$1" = remove ]; then
  for process in /proc/[0-9]*; do
    if [ "$(readlink "$process/exe" 2>/dev/null)" = /usr/bin/raiko-agent ]; then
      kill "\${process#/proc/}" 2>/dev/null || true
    fi
  done
fi
`;

export function agentDeb({ version, binary, icon, readme, date }) {
  return buildDeb({
    date,
    control: {
      Package: 'raiko-agent',
      Version: version,
      Architecture: 'amd64',
      Maintainer: 'The RAIKO project',
      Homepage: 'https://github.com/methan6427/R.A.I.K.O',
      Section: 'utils',
      Priority: 'optional',
      Depends: 'libc6, libstdc++6',
      Recommends: 'xdg-utils',
      Description: 'control this PC from your phone with RAIKO',
    },
    scripts: { prerm: BEFORE_REMOVAL },
    files: [
      { path: 'usr/bin/raiko-agent', body: binary, mode: 0o755 },
      { path: 'usr/share/applications/raiko-agent.desktop', body: MENU_ENTRY },
      { path: 'usr/share/icons/hicolor/192x192/apps/raiko-agent.png', body: icon },
      { path: 'usr/share/doc/raiko-agent/README', body: readme },
    ],
  });
}
