@echo off
chcp 936 >nul
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title aicockpit-go 发布

where node >nul 2>nul || (echo [错误] 未找到 Node.js，请先安装 Node.js 20 或更高版本。& pause & exit /b 1)
if not exist "node_modules" (
  echo 首次运行，正在安装依赖...
  call npm install || (echo [错误] npm install 失败 & pause & exit /b 1)
)

:menu
cls
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "CUR=%%v"
echo ==============================================
echo   aicockpit-go 发布到私有仓库
echo   当前版本：%CUR%
echo ==============================================
echo.
echo   1. 发布当前版本（%CUR%，首次发布用这个）
echo   2. 修复版本   patch  （x.y.Z +1）
echo   3. 功能版本   minor  （x.Y.0 +1）
echo   4. 大版本     major  （X.0.0 +1）
echo   5. 指定版本号
echo   6. 预演（只构建打包，不改版本、不上传）
echo   0. 退出
echo.
set "SEL="
set /p "SEL=请选择 [0-6]："
for /f "tokens=1" %%a in ("!SEL!") do set "SEL=%%a"

set "BUMP="
if "%SEL%"=="0" exit /b 0
if "%SEL%"=="1" goto ask_push
if "%SEL%"=="2" set "BUMP=patch" & goto ask_push
if "%SEL%"=="3" set "BUMP=minor" & goto ask_push
if "%SEL%"=="4" set "BUMP=major" & goto ask_push
if "%SEL%"=="5" goto ask_version
if "%SEL%"=="6" goto dry_run
echo 无效的选择。
pause
goto menu

:ask_version
set "BUMP="
set /p "BUMP=请输入版本号（例如 1.2.3）："
for /f "tokens=1" %%a in ("!BUMP!") do set "BUMP=%%a"
if not defined BUMP goto menu
goto ask_push

:ask_push
set "PUSH="
set "ANS="
set /p "ANS=发布成功后推送提交和 tag 到 GitHub？[Y/n]："
for /f "tokens=1" %%a in ("!ANS!") do set "ANS=%%a"
if /i not "%ANS%"=="n" set "PUSH=--push"
echo.
echo 即将执行：npm run release -- %BUMP% %PUSH%
set "ANS="
set /p "ANS=确认发布？[y/N]："
for /f "tokens=1" %%a in ("!ANS!") do set "ANS=%%a"
if /i not "%ANS%"=="y" goto menu
call npm run release -- %BUMP% %PUSH%
goto done

:dry_run
call npm run release -- --dry-run --allow-dirty
goto done

:done
echo.
if errorlevel 1 (echo [失败] 请查看上方输出。) else (echo [完成])
pause
goto menu
