@echo off
rem Lanceur Windows : double-cliquer sur ce fichier.
rem 1re fois : installe les composants, construit l'interface, reprend le dossier "reprise" s'il existe
rem ou cree le compte administrateur. Ensuite : lance l'application sur http://127.0.0.1:3000
setlocal
cd /d "%~dp0"
title Pilotage de chantier
set PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
echo.
echo === Pilotage de chantier ===
echo Dossier : %CD%
echo.

where node >nul 2>nul
if errorlevel 1 goto nonode

if exist "node_modules\" goto build
echo [1/3] Installation des composants : quelques minutes, une seule fois...
call npm install
if errorlevel 1 goto erreur

:build
if exist "dist\index.html" goto donnees
echo [2/3] Construction de l'interface...
call npm run build
if errorlevel 1 goto erreur

:donnees
if exist "data\chantier.sqlite" goto lancer
if exist "reprise\chantier.sqlite" goto reprise
goto admin

:reprise
echo Reprise des donnees du dossier "reprise"...
call npm run restore -- reprise
if errorlevel 1 goto erreur
goto lancer

:admin
echo Premiere utilisation : creation du compte administrateur.
set /p ADMIN_MAIL=Votre adresse e-mail : 
set /p ADMIN_NOM=Votre nom : 
call npm run create-admin -- "%ADMIN_MAIL%" "%ADMIN_NOM%"
if errorlevel 1 goto erreur
echo.
echo NOTEZ le mot de passe affiche ci-dessus, puis appuyez sur une touche.
pause >nul

:lancer
echo [3/3] Application lancee sur http://127.0.0.1:3000
echo Laissez cette fenetre ouverte. Pour arreter : fermez-la ou faites Ctrl+C.
start "" /min cmd /c "timeout /t 6 /nobreak >nul && start http://127.0.0.1:3000"
call npm start
goto fin

:nonode
echo Node.js n'est pas installe sur ce PC.
echo Installez Node.js version 22 depuis https://nodejs.org/fr/download puis relancez ce fichier.
pause
exit /b 1

:erreur
echo.
echo Une erreur s'est produite. Faites une capture de cette fenetre et envoyez-la.
pause
exit /b 1

:fin
pause
