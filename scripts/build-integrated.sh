#!/usr/bin/env bash
set -euo pipefail
npm install --no-audit --no-fund
if ! command -v python3 >/dev/null; then
  echo 'Python 3 não disponível neste runtime. Use o Dockerfile incluído para hospedar os dois sistemas.' >&2
  exit 1
fi
python3 -m venv .python-env
.python-env/bin/python -m pip install --no-cache-dir -r integrated-bot/requirements.txt
.python-env/bin/python -m py_compile integrated-bot/bot.py integrated-bot/pixgo_mirror.py integrated-bot/sales_notices.py integrated-bot/campaign_creatives.py

# Isolate OpenJarvis cloud inference from the Telegram bot runtime.
python3 -m venv .oj-env
.oj-env/bin/python -m pip install --no-cache-dir --no-deps openjarvis==1.0.4
.oj-env/bin/python -m pip install --no-cache-dir openai==2.54.0 tomlkit rich click croniter 'tomli; python_version < "3.11"'
.oj-env/bin/python -I pixgo_oj.py --check
