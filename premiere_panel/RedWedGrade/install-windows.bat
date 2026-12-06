@echo off
rem Red Wed Grade: installs the panel for Premiere Pro (this Windows user only)
set DEST=%APPDATA%\Adobe\CEP\extensions\RedWedGrade
if exist "%DEST%" rmdir /s /q "%DEST%"
xcopy /e /i /y "%~dp0." "%DEST%" >nul
for %%V in (9 10 11 12 13) do reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
echo.
echo Red Wed Grade is installed. Restart Premiere Pro, then open Window ^> Extensions ^> Red Wed Grade.
echo.
pause
