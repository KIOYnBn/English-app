Unicode true

!ifndef SRC_DIR
  !define SRC_DIR "win-unpacked"
!endif

!define APP_NAME "拾词"
!define APP_VERSION "1.2.4"
!define APP_EXE "拾词.exe"
!define REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ShiciNotebook"

Name "${APP_NAME} ${APP_VERSION}"
Icon "build\icon.ico"
UninstallIcon "build\icon.ico"
OutFile "拾词-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\ShiciNotebook"
InstallDirRegKey HKCU "${REG_KEY}" "InstallLocation"
RequestExecutionLevel user
ShowInstDetails show
ShowUnInstDetails show

Page Directory
Page InstFiles

UninstPage UninstConfirm
UninstPage InstFiles

Section "安装"
  ; 结束正在运行的旧版本，避免 exe/dll 被占用导致写入失败。
  ExecWait 'taskkill /F /IM "${APP_EXE}" /T' $0
  Sleep 800

  SetOutPath $INSTDIR
  File /r "${SRC_DIR}\*.*"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateDirectory "$INSTDIR\data"

  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\uninstall.exe"

  WriteRegStr HKCU "${REG_KEY}" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKCU "${REG_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${REG_KEY}" "DisplayIcon" '"$INSTDIR\${APP_EXE}",0'
  WriteRegStr HKCU "${REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG_KEY}" "Publisher" "拾词"
  WriteRegDWORD HKCU "${REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REG_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  ExecWait 'taskkill /F /IM "${APP_EXE}" /T' $0
  Sleep 800

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${REG_KEY}"
SectionEnd
