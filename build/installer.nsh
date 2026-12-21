; Writ's own additions to its installer (electron-builder's NSIS installer, run inside Vestibulum).
;
; Writ is offered in "Open with" for Word documents (.docx) and Markdown documents (.md), without
; taking them over: Word (or Jot, or whatever opens them today) stays the app a double-click opens. Only Bjørnar chooses that, in
; Windows' own "Open with → Choose another app" or Default apps.
;
; 1.2.0 (21 December 2026, his wish): Writ is also listed in Windows' Default apps on its own page
; (its "capabilities", and its name in RegisteredApplications), so Atelier's "Choose it in Default
; apps" opens a page with Writ's two file types and one "Set default". That takes nothing over by
; itself either: the choice is still his, made on that page.

!define CAPS "Software\Kingfire\Writ\Capabilities"

!macro customInstall
  WriteRegStr HKCU "Software\Classes\Writ.Document" "" "Word document"
  WriteRegStr HKCU "Software\Classes\Writ.Document\DefaultIcon" "" "$INSTDIR\Writ.exe,0"
  WriteRegStr HKCU "Software\Classes\Writ.Document\shell\open\command" "" '"$INSTDIR\Writ.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.docx\OpenWithProgids" "Writ.Document" ""
  WriteRegStr HKCU "Software\Classes\Applications\Writ.exe" "FriendlyAppName" "Writ"
  WriteRegStr HKCU "Software\Classes\Writ.Markdown" "" "Markdown document"
  WriteRegStr HKCU "Software\Classes\Writ.Markdown\DefaultIcon" "" "$INSTDIR\Writ.exe,0"
  WriteRegStr HKCU "Software\Classes\Writ.Markdown\shell\open\command" "" '"$INSTDIR\Writ.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "Writ.Markdown" ""
  WriteRegStr HKCU "Software\Classes\Applications\Writ.exe\SupportedTypes" ".docx" ""
  WriteRegStr HKCU "Software\Classes\Applications\Writ.exe\SupportedTypes" ".md" ""
  WriteRegStr HKCU "Software\Classes\Applications\Writ.exe\shell\open\command" "" '"$INSTDIR\Writ.exe" "%1"'
  ; Writ in Default apps: its name, description, icon and the file types it opens
  WriteRegStr HKCU "${CAPS}" "ApplicationName" "Writ"
  WriteRegStr HKCU "${CAPS}" "ApplicationDescription" "Documents on a sheet of paper. Word files, or Markdown."
  WriteRegStr HKCU "${CAPS}" "ApplicationIcon" "$INSTDIR\Writ.exe,0"
  WriteRegStr HKCU "${CAPS}\FileAssociations" ".docx" "Writ.Document"
  WriteRegStr HKCU "${CAPS}\FileAssociations" ".md" "Writ.Markdown"
  WriteRegStr HKCU "Software\RegisteredApplications" "Writ" "${CAPS}"
  ; tell Explorer, so Default apps knows at once
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Classes\.docx\OpenWithProgids" "Writ.Document"
  DeleteRegKey HKCU "Software\Classes\Writ.Document"
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "Writ.Markdown"
  DeleteRegKey HKCU "Software\Classes\Writ.Markdown"
  DeleteRegKey HKCU "Software\Classes\Applications\Writ.exe"
  ; Writ out of Default apps again
  DeleteRegValue HKCU "Software\RegisteredApplications" "Writ"
  DeleteRegKey HKCU "${CAPS}"
  DeleteRegKey /ifempty HKCU "Software\Kingfire\Writ"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
