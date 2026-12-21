; The RAIKO app for Windows: controls your PCs from this one.
; Built with Inno Setup 6 (npm run installer:desktop), after flutter build windows.
;
; It asks nothing: it installs for this Windows user, without an administrator, and opens.

[Setup]
AppId=RAIKO.Desktop
AppName=RAIKO
AppVersion=0.3.0
AppPublisher=RAIKO
AppPublisherURL=https://github.com/methan6427/R.A.I.K.O
AppSupportURL=https://github.com/methan6427/R.A.I.K.O/issues
AppUpdatesURL=https://github.com/methan6427/R.A.I.K.O/releases

DefaultDirName={autopf}\RAIKO
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes

OutputDir=dist
OutputBaseFilename=raiko-desktop-setup-0.3.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\apps\desktop\windows\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\desktop.exe

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\apps\desktop\build\windows\x64\runner\Release\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\RAIKO"; Filename: "{app}\desktop.exe"; Comment: "Control your PCs"
Name: "{autodesktop}\RAIKO"; Filename: "{app}\desktop.exe"; Comment: "Control your PCs"

[Run]
Filename: "{app}\desktop.exe"; Flags: nowait skipifsilent
