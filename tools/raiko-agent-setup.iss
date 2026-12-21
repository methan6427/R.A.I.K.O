; The RAIKO Agent for Windows: lets a phone control this PC.
; Built with Inno Setup 6 (npm run installer).
;
; It asks nothing: it installs for this Windows user, without an administrator, and then
; starts the agent, whose page shows the code to scan. It never makes the agent start by
; itself; that is a switch on the agent's page.

[Setup]
AppId=RAIKO.Agent
AppName=RAIKO Agent
AppVersion=0.3.0
AppPublisher=RAIKO
AppPublisherURL=https://github.com/methan6427/R.A.I.K.O
AppSupportURL=https://github.com/methan6427/R.A.I.K.O/issues
AppUpdatesURL=https://github.com/methan6427/R.A.I.K.O/releases

DefaultDirName={autopf}\RAIKO Agent
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
; It stops its own copy itself, below.
CloseApplications=no

OutputDir=dist
OutputBaseFilename=raiko-agent-setup-0.3.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\apps\desktop\windows\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\raiko.ico

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "dist\raiko-agent.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\apps\desktop\windows\runner\resources\app_icon.ico"; DestDir: "{app}"; DestName: "raiko.ico"; Flags: ignoreversion
Source: "README-AGENT.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\RAIKO Agent"; Filename: "{app}\raiko-agent.exe"; IconFilename: "{app}\raiko.ico"; Comment: "Lets your phone control this PC"

[Registry]
; Writes nothing. Uninstalling removes what the switch on the agent's page wrote.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "RAIKO Agent"; Flags: dontcreatekey uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"; ValueType: none; ValueName: "RAIKO Agent"; Flags: dontcreatekey uninsdeletevalue

[Run]
Filename: "{app}\raiko-agent.exe"; Flags: nowait skipifsilent

[Code]
// The agent has no window to close, and Windows can't replace a program that runs.
procedure StopAgent;
var
  Code: Integer;
  Exe: String;
begin
  Exe := ExpandConstant('{app}\raiko-agent.exe');
  if not FileExists(Exe) then exit;
  StringChangeEx(Exe, '''', '''''', True);
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -Command "Get-Process raiko-agent -ErrorAction SilentlyContinue | ' +
    'Where-Object Path -eq ''' + Exe + ''' | ForEach-Object { $_.Kill(); $_.WaitForExit(5000) }"',
    '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopAgent;
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopAgent;
end;
