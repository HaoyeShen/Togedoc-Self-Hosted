Unicode True
RequestExecutionLevel user
Name "Togedoc Harness Community"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Togedoc Harness Community"
Icon "harness.ico"
SetCompressor /SOLID lzma
!include MUI2.nsh
!include LogicLib.nsh
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Togedoc Harness Community.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Section
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Togedoc Harness Community"
  SetOutPath "$INSTDIR"
  File /r "${BUNDLE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\Togedoc Harness Community.lnk" "$INSTDIR\Togedoc Harness Community.exe"
  WriteRegStr HKCU "Software\Classes\togedoc-community" "" "URL:Togedoc Harness Community"
  WriteRegStr HKCU "Software\Classes\togedoc-community" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\togedoc-community\shell\open\command" "" '$\"$INSTDIR\Togedoc Harness Community.exe$\" $\"%1$\"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarnessCommunity" "DisplayName" "Togedoc Harness Community"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarnessCommunity" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarnessCommunity" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
SectionEnd
Section "Uninstall"
  ReadRegStr $0 HKCU "Software\Classes\togedoc-community\shell\open\command" ""
  ${If} $0 == '$\"$INSTDIR\Togedoc Harness Community.exe$\" $\"%1$\"'
    DeleteRegKey HKCU "Software\Classes\togedoc-community"
  ${EndIf}
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarnessCommunity"
  Delete "$SMPROGRAMS\Togedoc Harness Community.lnk"
  RMDir /r "$LOCALAPPDATA\Programs\Togedoc Harness Community"
SectionEnd
