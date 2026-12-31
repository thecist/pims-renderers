!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

# An upgrade must never force-quit a writer with an unsent proposal.
!macro customCheckAppRunning
  checkPages:
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    ${If} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Save your work and close PIMS Pages before continuing." /SD IDCANCEL IDRETRY checkPages
      SetErrorLevel 2
      Quit
    ${EndIf}
!macroend

!macro customInit
  !include "WordFunc.nsh"
  ReadRegStr $R1 HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
  ${If} $R1 != ""
    ${VersionCompare} "$R1" "${VERSION}" $R2
    ${If} $R2 == 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "A newer version of PIMS Pages is already installed." /SD IDOK
      SetErrorLevel 3
      Quit
    ${EndIf}
  ${EndIf}
!macroend
