@echo off
REM ============================================================================
REM Build AiBridge end-to-end.
REM   1. -buildData       -> resourceDatabase.rdb (skipped if Workbench is open
REM                          on this project - CLI silently no-ops when locked).
REM   2. Stage a deploy folder under packed\AiBridge\ that the Reforger Linux
REM      dedicated server can mount directly.
REM   3. Zip the deploy folder into AiBridge.pak as a portable artifact.
REM
REM IMPORTANT: cmd.exe's parser breaks on parentheses inside `if ( ... )` blocks
REM AND inside `echo ...` lines when the surrounding context expects a block.
REM This script uses `goto` for branching and avoids parens in echo lines.
REM
REM Save with CRLF line endings - LF-only breaks cmd word boundaries.
REM ============================================================================

setlocal enableextensions

set "WB=C:\Program Files (x86)\Steam\steamapps\common\Arma Reforger Tools\Workbench\ArmaReforgerWorkbenchSteamDiag.exe"
set "GPROJ=%~dp0AiBridge.gproj"
set "RDB=%~dp0resourceDatabase.rdb"
set "PACKED_DIR=%~dp0packed"
set "DEPLOY_DIR=%~dp0packed\AiBridge"
set "PAK=%~dp0AiBridge.pak"

if not exist "%WB%" goto :wb_missing
if not exist "%GPROJ%" goto :gproj_missing

echo [build] Step 1 of 3: try -buildData via CLI
"%WB%" -wbModule=ResourceManager -buildData -gproj="%GPROJ%" -platform=HEADLESS
REM CLI returns 0 even when locked. Check the rdb afterward.
if not exist "%RDB%" goto :rdb_missing_hint
for %%I in ("%RDB%") do if %%~zI EQU 0 goto :rdb_empty_hint
echo [build] resourceDatabase.rdb OK

echo [build] Step 2 of 3: stage deploy folder
if exist "%DEPLOY_DIR%" rmdir /s /q "%DEPLOY_DIR%"
mkdir "%DEPLOY_DIR%"
copy /Y "%GPROJ%" "%DEPLOY_DIR%\AiBridge.gproj" >nul
copy /Y "%RDB%" "%DEPLOY_DIR%\resourceDatabase.rdb" >nul
xcopy /Y /E /I /Q "%~dp0Scripts" "%DEPLOY_DIR%\Scripts" >nul
echo [build] deploy folder ready at %DEPLOY_DIR%

echo [build] Step 3 of 3: zip into AiBridge.pak
if exist "%PAK%" del "%PAK%"
set "TMP_ZIP=%~dp0AiBridge.zip"
if exist "%TMP_ZIP%" del "%TMP_ZIP%"
powershell -NoProfile -Command "Compress-Archive -Path '%DEPLOY_DIR%\*' -DestinationPath '%TMP_ZIP%' -Force"
if errorlevel 1 goto :zip_failed
if not exist "%TMP_ZIP%" goto :zip_failed
ren "%TMP_ZIP%" "AiBridge.pak"
if not exist "%PAK%" goto :zip_failed
copy /Y "%PAK%" "%DEPLOY_DIR%\data.pak" >nul
echo [build] AiBridge.pak created

echo.
echo [build] Done. Outputs:
dir "%RDB%" 2>nul | findstr resourceDatabase
dir "%PAK%" 2>nul | findstr AiBridge.pak
echo Deploy folder: %DEPLOY_DIR%
echo.
echo [build] To mount on the Linux server, add to server/docker-compose.yml:
echo            - ./mods/AiBridge/packed/AiBridge:/home/steam/reforger/workshop/AiBridge:ro
echo         and add the addon to ADDITIONAL_PARAMETERS:
echo            -addons AiBridge
endlocal
exit /b 0

:wb_missing
echo [build] ERROR: Workbench not found at %WB%
echo         Install Arma Reforger Tools via Steam first.
endlocal & exit /b 1

:gproj_missing
echo [build] ERROR: gproj not found at %GPROJ%
endlocal & exit /b 1

:rdb_missing_hint
echo.
echo [build] ERROR: resourceDatabase.rdb is missing after -buildData.
echo         Most common cause: Workbench is currently open with this project.
echo         The CLI -buildData silently no-ops when the project is locked.
echo         FIX: close the Enfusion Workbench window for AI Bridge (and any
echo              other Workbench instances on this machine), then re-run
echo              this build.bat. Alternatively, inside Workbench use
echo              File ^> Save All to write the rdb, then re-run build.bat
echo              (it will pick up the existing rdb and skip CLI build).
endlocal & exit /b 1

:rdb_empty_hint
echo.
echo [build] ERROR: resourceDatabase.rdb is 0 bytes. -buildData ran but did not
echo         write the rdb. Usually means Workbench is open on this project
echo         and the CLI is locked out. Close Workbench and re-run.
endlocal & exit /b 1

:zip_failed
echo [build] ERROR: failed to create AiBridge.pak via Compress-Archive
endlocal & exit /b 1
