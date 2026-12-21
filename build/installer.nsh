# Grillo's own step in the Windows uninstaller. electron-builder includes this file by its name.
#
# The settings file holds unfinished work, so it stays, and so does the copy Grillo makes of a damaged one. Everything
# else in the app data folder (the speech model, Electron's caches) and the update folder can be downloaded or made
# again, so it goes. The project copies in the home folder are never touched.
#
# An update, and an install over an older version, run this uninstaller too, with --updated: then nothing is deleted.
# Grillo installs for one person (never for the whole computer), so $APPDATA and $LOCALAPPDATA are that person's own.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $R0
    Push $R1

    FindFirst $R0 $R1 "$APPDATA\${PRODUCT_FILENAME}\*.*"
    ${doWhile} $R1 != ""
      ${if} $R1 != "."
      ${andIf} $R1 != ".."
      ${andIf} $R1 != "settings.json"
      ${andIf} $R1 != "settings.json.corrupt"
        # The first line removes a folder, the second a file; each does nothing on the other kind.
        RMDir /r "$APPDATA\${PRODUCT_FILENAME}\$R1"
        Delete "$APPDATA\${PRODUCT_FILENAME}\$R1"
      ${endIf}
      FindNext $R0 $R1
    ${loop}
    FindClose $R0
    # Without /r this removes the folder only when nothing was kept in it.
    RMDir "$APPDATA\${PRODUCT_FILENAME}"

    # The update folder's name is the first part of "<package name>-updater\installer.exe".
    !searchparse "${APP_INSTALLER_STORE_FILE}" "" UPDATE_FOLDER_NAME "\"
    RMDir /r "$LOCALAPPDATA\${UPDATE_FOLDER_NAME}"

    Pop $R1
    Pop $R0
  ${endIf}
!macroend
