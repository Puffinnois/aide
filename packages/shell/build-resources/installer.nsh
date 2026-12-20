; Included by electron-builder's NSIS installer (electron-builder.yml, nsis.include).

; electron-updater keeps the last installer and the downloaded updates in
; %LOCALAPPDATA%\<package name>-updater (aide-updater; the update-test builds have their own), of no
; use once the app is gone. An update runs the old uninstaller too, and must keep that folder: the
; next update is built against it. The data folder in %APPDATA% is left alone
; (deleteAppDataOnUninstall: false, spec §12.1).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; Electron keeps per-user folders even when the program was installed for everyone.
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  ${endIf}
!macroend
