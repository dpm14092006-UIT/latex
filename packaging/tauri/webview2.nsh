; The app draws with WebView2. Windows 11 has it; an older Windows may not, and
; then the small installer of Microsoft fetches it.
!macro customInstall
  !define WEBVIEW2 "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
  ReadRegStr $R0 HKLM "SOFTWARE\WOW6432Node\${WEBVIEW2}" "pv"
  ${if} $R0 == ""
  ${orIf} $R0 == "0.0.0.0"
    ReadRegStr $R0 HKCU "Software\${WEBVIEW2}" "pv"
  ${endIf}
  ${if} $R0 == ""
  ${orIf} $R0 == "0.0.0.0"
    File "/oname=$PLUGINSDIR\webview2.exe" "${PROJECT_DIR}\tools\webview2\MicrosoftEdgeWebview2Setup.exe"
    ExecWait '"$PLUGINSDIR\webview2.exe" /silent /install' $R0
    ${if} $R0 != 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "Chưa cài được Microsoft WebView2 (mã $R0). Hãy nối mạng rồi chạy lại bộ cài này." /SD IDOK
    ${endIf}
  ${endIf}
  ClearErrors
!macroend
