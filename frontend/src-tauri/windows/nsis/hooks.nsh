; Explorer's Print and drag-to-printer verbs (src/shell_print). "PDF Document" is the file
; class Tauri registers for .pdf (fileAssociations[0].name); its uninstaller deletes that key.

!macro STIRLING_PRINT_VERBS CLASS
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\print\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --print "%1"'
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\printto\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --print-to "%2" "%1"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro STIRLING_PRINT_VERBS "PDF Document"
  !insertmacro STIRLING_PRINT_VERBS "Applications\${MAINBINARYNAME}.exe"
  ; A shell key without open makes Explorer fall back to print on double-click (#9301).
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell" "" "open"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell" ""
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\print"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\printto"
  DeleteRegKey /ifempty SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell"
  DeleteRegKey /ifempty SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
!macroend
