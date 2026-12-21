; R.A.I.K.O Agent Windows Installer
; Built with Inno Setup 6.x (https://jrsoftware.org/isdl.php)

[Setup]
AppName=R.A.I.K.O Agent
AppVersion=0.3.0
AppPublisher=R.A.I.K.O
AppPublisherURL=https://github.com/methan6427/R.A.I.K.O
AppSupportURL=https://github.com/methan6427/R.A.I.K.O/issues
AppUpdatesURL=https://github.com/methan6427/R.A.I.K.O/releases

DefaultDirName={pf}\R.A.I.K.O Agent
DefaultGroupName=R.A.I.K.O Agent
OutputDir=dist
OutputBaseFilename=raiko-agent-setup-0.3.0
Compression=lzma2
SolidCompression=yes
UninstallDisplayIcon={app}\raiko-agent.exe

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
; Main executable
Source: "dist\raiko-agent.exe"; DestDir: "{app}"; Flags: ignoreversion

; README
Source: "README-AGENT.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\R.A.I.K.O"; Filename: "{app}\raiko-agent.exe"
Name: "{group}\Uninstall"; Filename: "{uninstallexe}"
Name: "{commondesktop}\R.A.I.K.O"; Filename: "{app}\raiko-agent.exe"; Tasks: desktopicon

[Run]
; The agent opens its own page, where the PC is added to the phone
Filename: "{app}\raiko-agent.exe"; Description: "Start R.A.I.K.O and add this PC to your phone"; Flags: postinstall nowait

[UninstallDelete]
Type: dirifempty; Name: "{app}"
