#!/bin/sh
# Installed wrapper. All operations use the same unprivileged identity as the service.
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
case "${1:-}" in
  start|stop|restart|status) exec systemctl "$1" togedoc.service ;;
  health|console|invite|pair|install-client|doctor) ;;
  *) echo "Usage: togedoc {status|start|stop|restart|health|console [--revoke-all]|invite|pair|install-client|doctor}" >&2; exit 2 ;;
esac
cd /opt/togedoc-server/current
export DATA_DIR=/var/lib/togedoc TOGEDOC_CONFIG=/etc/togedoc/config.toml
if [ "$(id -u)" -eq 0 ]; then
  exec runuser -u togedoc -- ./togedoc "$@"
fi
if [ "$(id -un)" != togedoc ]; then
  echo "Run with sudo to manage the local service." >&2
  exit 1
fi
exec ./togedoc "$@"
