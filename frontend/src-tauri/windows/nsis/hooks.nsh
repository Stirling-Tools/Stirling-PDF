; Explorer's Print and drag-to-printer verbs (src/shell_print). "PDF Document" is the file
; class Tauri registers for .pdf (fileAssociations[0].name); its uninstaller deletes that key.

!macro STIRLING_PRINT_VERBS CLASS
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\print\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --print "%1"'
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\printto\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --print-to "%2" "%1"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro STIRLING_PRINT_VERBS "PDF Document"
  !insertmacro STIRLING_PRINT_VERBS "Applications\${MAINBINARYNAME}.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\print"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\printto"
!macroend
