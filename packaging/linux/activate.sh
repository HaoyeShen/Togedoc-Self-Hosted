#!/bin/sh
set -eu
export PATH=/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
if [ -d /run/systemd/system ]; then
  systemctl daemon-reload
  systemctl enable togedoc.service
  systemctl restart togedoc.service
  for attempt in $(seq 1 40); do
    if systemctl is-active --quiet togedoc.service && togedoc health >/dev/null 2>&1; then
      togedoc doctor
      echo 'Admin console: run sudo togedoc console to get a single-use code.'
      exit 0
    fi
    sleep 1
  done
  echo 'Startup failed. Check journalctl -u togedoc.service and /etc/togedoc/config.toml.' >&2
  exit 1
fi
echo 'Installed. Once booted with systemd, run: sudo systemctl enable --now togedoc.service'
