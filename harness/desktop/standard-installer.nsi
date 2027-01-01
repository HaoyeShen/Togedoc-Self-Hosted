Unicode True
RequestExecutionLevel user
Name "Togedoc Harness"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Togedoc Harness"
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "Togedoc Harness"
VIAddVersionKey /LANG=2052 "FileDescription" "Togedoc Harness 安装程序"
VIAddVersionKey /LANG=2052 "CompanyName" "Togedoc"
VIAddVersionKey /LANG=2052 "LegalCopyright" "Copyright (c) 2026, HaoyeShen and Togedoc contributors"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include StrFunc.nsh
${StrStr}
${UnStrStr}
!define MUI_ICON "harness.ico"
!define MUI_UNICON "harness.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Togedoc Harness.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

!macro RequireClosedApp Prefix Search Action
  Function ${Prefix}RequireClosedApp
    check:
    nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq Togedoc Harness.exe" /FO CSV /NH'
    Pop $0
    Pop $1
    ${If} $0 == 0
      ${${Search}} $1 $1 '"Togedoc Harness.exe"'
      StrCmp $1 "" done
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "请先保存文件并退出 Togedoc Harness，然后点击「重试」继续${Action}。" /SD IDCANCEL IDRETRY check
    ${Else}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "无法确认 Togedoc Harness 已退出，请点击「重试」重新检查。" /SD IDCANCEL IDRETRY check
    ${EndIf}
    SetErrorLevel 2
    Abort
    done:
  FunctionEnd
!macroend

!insertmacro RequireClosedApp "" StrStr "安装"
!insertmacro RequireClosedApp "un." UnStrStr "卸载"

Section
  Call RequireClosedApp
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Togedoc Harness"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  SetOutPath "$INSTDIR"
  File /r "${BUNDLE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\Togedoc Harness.lnk" "$INSTDIR\Togedoc Harness.exe"
  WriteRegStr HKCU "Software\Classes\togedoc" "" "URL:Togedoc Harness"
  WriteRegStr HKCU "Software\Classes\togedoc" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\togedoc\shell\open\command" "" '$\"$INSTDIR\Togedoc Harness.exe$\" $\"%1$\"'
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "DisplayName" "Togedoc Harness"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "Publisher" "Togedoc"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "DisplayIcon" "$INSTDIR\Togedoc Harness.exe,0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "NoRepair" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  Call un.RequireClosedApp
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Togedoc Harness"
  ReadRegStr $0 HKCU "Software\Classes\togedoc\shell\open\command" ""
  ${If} $0 == '$\"$INSTDIR\Togedoc Harness.exe$\" $\"%1$\"'
    DeleteRegKey HKCU "Software\Classes\togedoc"
  ${EndIf}
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TogedocHarness"
  Delete "$SMPROGRAMS\Togedoc Harness.lnk"
  RMDir /r "$INSTDIR"
SectionEnd
