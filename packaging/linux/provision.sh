#!/bin/sh
# Shared setup for systemd machines. The binary and configuration remain root-owned.
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 027
if ! getent group togedoc >/dev/null; then groupadd --system togedoc; fi
if ! id -u togedoc >/dev/null 2>&1; then
  useradd --system --gid togedoc --no-create-home --home-dir /var/lib/togedoc --shell /usr/sbin/nologin togedoc
fi
if [ "$(id -u togedoc)" = 0 ] || [ "$(id -gn togedoc)" != togedoc ]; then
  echo 'Unexpected togedoc user or group. Check the system account before continuing.' >&2; exit 1
fi
install -d -m 0700 -o togedoc -g togedoc /var/lib/togedoc
install -d -m 0750 -o root -g togedoc /etc/togedoc
if [ ! -e /etc/togedoc/config.toml ]; then
  next=$(mktemp /etc/togedoc/.new.XXXXXXXX)
  trap 'rm -f "$next"' EXIT
  /opt/togedoc-server/current/python/bin/python3 -I -B /opt/togedoc-server/current/linux-config.py "$@" > "$next"
  chown root:togedoc "$next"
  chmod 0640 "$next"
  mv "$next" /etc/togedoc/config.toml
else
  echo 'Keeping existing /etc/togedoc/config.toml and /var/lib/togedoc.'
fi
