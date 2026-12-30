@echo off
setlocal
cd /d "%~dp0android"
set "APP_NAME=%~1"
if "%APP_NAME%"=="" set "APP_NAME=Castle Hunt"
set "APP_VER=%~2"
if "%APP_VER%"=="" set "APP_VER=1.0.0"
set "REPO=%~3"
if "%REPO%"=="" set "REPO=meetvora1883/castle-hunt"

if "%ANDROID_HOME%"=="" (
    if exist "%LOCALAPPDATA%\Android\Sdk" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
)
if "%ANDROID_SDK_ROOT%"=="" if not "%ANDROID_HOME%"=="" set "ANDROID_SDK_ROOT=%ANDROID_HOME%"

if exist "gradlew.bat" (
    call gradlew.bat assembleRelease "-PappName=%APP_NAME%" "-PappVersion=%APP_VER%" "-Prepo=%REPO%" --no-daemon
) else (
    call gradle assembleRelease "-PappName=%APP_NAME%" "-PappVersion=%APP_VER%" "-Prepo=%REPO%" --no-daemon
)
if errorlevel 1 exit /b %errorlevel%
echo APK: android\app\build\outputs\apk\release\app-release.apk
