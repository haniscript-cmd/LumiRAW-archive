; LumiRaw Windows Explorer context menu integration (HKCU - no Admin UAC required)
!macro customInstall
  WriteRegStr HKCU "Software\Classes\Directory\shell\LumiRAW" "" "Open in LumiRAW"
  WriteRegStr HKCU "Software\Classes\Directory\shell\LumiRAW" "Icon" "$INSTDIR\LumiRaw.exe,0"
  WriteRegStr HKCU "Software\Classes\Directory\shell\LumiRAW\command" "" '"$INSTDIR\LumiRaw.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\LumiRAW" "" "Open in LumiRAW"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\LumiRAW" "Icon" "$INSTDIR\LumiRaw.exe,0"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\LumiRAW\command" "" '"$INSTDIR\LumiRaw.exe" "%V"'

  WriteRegStr HKCU "Software\Classes\Drive\shell\LumiRAW" "" "Open in LumiRAW"
  WriteRegStr HKCU "Software\Classes\Drive\shell\LumiRAW" "Icon" "$INSTDIR\LumiRaw.exe,0"
  WriteRegStr HKCU "Software\Classes\Drive\shell\LumiRAW\command" "" '"$INSTDIR\LumiRaw.exe" "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\Directory\shell\LumiRAW"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\LumiRAW"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\LumiRAW"
!macroend
