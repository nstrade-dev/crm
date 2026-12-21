NS Trade Reactor (Windows)
==========================

Runs Bot > Reaction and Bot > Security from the NS Trade dashboard, using your Telegram accounts.
Your accounts, reactions, groups and rules are all managed in the dashboard. This folder only runs them.

INSTALL (once)
  1. In Supabase > SQL Editor, run 0006_reactions.sql and 0007_security.sql (if not done yet).
  2. Copy this folder to the VPS, for example C:\nstrade\reactor
  3. Double-click install.bat and say Yes to the administrator question.
     It installs Node.js if needed, asks for the Supabase Project URL and service role key
     (Supabase > Project Settings > API), tests them, and starts the Reactor as a Windows service
     that starts by itself after a reboot.
  4. Open the dashboard > Bot > Reaction. The top right should say "Reactor online".

EVERY DAY
  logs.bat       watch what it is doing
  restart.bat    restart it
  stop.bat       stop it
  uninstall.bat  remove the service

UPDATE TO A NEW VERSION
  Replace reactor.mjs with the new one, then double-click restart.bat.
  Keep the .env file: it holds your database connection.

GOOD TO KNOW
  - Run only ONE Reactor. If a second one starts (here or on another VPS), it waits and does nothing,
    and the log says where the other one is running.
  - The .env file holds the database key. Only administrators can read it. Never share it.
  - Telegram login sessions are not stored in this folder. They stay in the database and cannot be read
    from the dashboard.
