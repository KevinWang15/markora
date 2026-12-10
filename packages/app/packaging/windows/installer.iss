#ifndef AppVersion
  #define AppVersion "0.5.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\..\release\win-x64"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\..\..\artifacts"
#endif
#ifndef IconFile
  #define IconFile "..\..\public\icon.ico"
#endif

[Setup]
AppId={{B6C4E81C-3E9E-4B1D-9A74-8D6C3F0E7A21}
AppName=Markora
AppVersion={#AppVersion}
AppVerName=Markora {#AppVersion}
AppPublisher=Markora
AppPublisherURL=https://github.com/KevinWang15/markora
AppSupportURL=https://github.com/KevinWang15/markora/issues
DefaultDirName={autopf}\Markora
DefaultGroupName=Markora
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\Markora.exe
UninstallDisplayName=Markora
OutputDir={#OutputDir}
OutputBaseFilename=Markora-windows-x64-setup
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
ChangesAssociations=yes
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "associate_md"; Description: "Register Markora for Markdown files (.md, .markdown, .mdown, .mkd)"; GroupDescription: "File Associations:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Markora"; Filename: "{app}\Markora.exe"
Name: "{autodesktop}\Markora"; Filename: "{app}\Markora.exe"; Tasks: desktopicon

[Registry]
Root: HKA; Subkey: "Software\Classes\Markora.Markdown"; ValueType: string; ValueName: ""; ValueData: "Markdown Document"; Flags: uninsdeletekey; Tasks: associate_md
Root: HKA; Subkey: "Software\Classes\Markora.Markdown\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\Markora.exe"",0"; Tasks: associate_md
Root: HKA; Subkey: "Software\Classes\Markora.Markdown\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\Markora.exe"" ""%1"""; Tasks: associate_md

Root: HKA; Subkey: "Software\Classes\.md\OpenWithProgids"; ValueType: none; ValueName: "Markora.Markdown"; Flags: uninsdeletevalue; Tasks: associate_md
Root: HKA; Subkey: "Software\Classes\.markdown\OpenWithProgids"; ValueType: none; ValueName: "Markora.Markdown"; Flags: uninsdeletevalue; Tasks: associate_md
Root: HKA; Subkey: "Software\Classes\.mdown\OpenWithProgids"; ValueType: none; ValueName: "Markora.Markdown"; Flags: uninsdeletevalue; Tasks: associate_md
Root: HKA; Subkey: "Software\Classes\.mkd\OpenWithProgids"; ValueType: none; ValueName: "Markora.Markdown"; Flags: uninsdeletevalue; Tasks: associate_md

Root: HKA; Subkey: "Software\Markora\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "Markora"; Flags: uninsdeletekey; Tasks: associate_md
Root: HKA; Subkey: "Software\Markora\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "A hackable, Typora-style Markdown editor."; Tasks: associate_md
Root: HKA; Subkey: "Software\Markora\Capabilities\FileAssociations"; ValueType: string; ValueName: ".md"; ValueData: "Markora.Markdown"; Tasks: associate_md
Root: HKA; Subkey: "Software\Markora\Capabilities\FileAssociations"; ValueType: string; ValueName: ".markdown"; ValueData: "Markora.Markdown"; Tasks: associate_md
Root: HKA; Subkey: "Software\Markora\Capabilities\FileAssociations"; ValueType: string; ValueName: ".mdown"; ValueData: "Markora.Markdown"; Tasks: associate_md
Root: HKA; Subkey: "Software\Markora\Capabilities\FileAssociations"; ValueType: string; ValueName: ".mkd"; ValueData: "Markora.Markdown"; Tasks: associate_md
Root: HKA; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "Markora"; ValueData: "Software\Markora\Capabilities"; Flags: uninsdeletevalue; Tasks: associate_md

[Run]
Filename: "{app}\Markora.exe"; Description: "{cm:LaunchProgram,Markora}"; Flags: nowait postinstall skipifsilent
