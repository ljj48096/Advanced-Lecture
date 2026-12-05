@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动同济高等讲堂控制台…
python webui.py
pause
