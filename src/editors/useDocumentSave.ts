import { useCallback, useRef, useState } from "react";
import type { WebsocketProvider } from "y-websocket";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";

const SAVE_MESSAGE = 4;
export const saveCommand = {
  save: 1,
  enable: 2,
  disable: 3,
  version: 4,
} as const;
type Command = (typeof saveCommand)[keyof typeof saveCommand];

function send(provider: WebsocketProvider, command: number, sequence = 0) {
  if (!provider.wsconnected || provider.ws?.readyState !== WebSocket.OPEN)
    return false;
  const packet = encoding.createEncoder();
  encoding.writeVarUint(packet, SAVE_MESSAGE);
  encoding.writeVarUint(packet, command);
  if (!command) encoding.writeVarUint(packet, sequence);
  provider.ws.send(encoding.toUint8Array(packet));
  return true;
}

export function useDocumentSave(
  notify: (message: string, error?: boolean) => void,
  onQuotaFull?: (full: boolean) => void,
) {
  const active = useRef<WebsocketProvider | null>(null);
  const pending = useRef<Command | null>(null);
  const pendingResolve = useRef<((ok: boolean) => void) | null>(null);
  const quotaCb = useRef(onQuotaFull);
  quotaCb.current = onQuotaFull;
  const [automatic, setAutomatic] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [versionCount, setVersionCount] = useState(0);
  const finishPending = (ok: boolean) => {
    const resolve = pendingResolve.current;
    pending.current = null;
    pendingResolve.current = null;
    setSaving(false);
    resolve?.(ok);
  };
  const bind = useCallback(
    (p: WebsocketProvider) => {
      active.current = p;
      finishPending(false);
      setAutomatic(false);
      setDirty(false);
      setReady(false);
      let sequence = 0,
        confirmed = 0;
      const probe = () => send(p, 0, sequence);
      const sync = (synced: boolean) => {
        if (synced) probe();
      };
      function update(_update: Uint8Array, origin: unknown) {
        if (origin === p) return;
        sequence++;
        setDirty(true);
        probe();
      }
      function disconnected() {
        setReady(false);
        if (pending.current) notify("连接中断，请在重连后确认保存状态", true);
        finishPending(false);
      }
      p.messageHandlers[SAVE_MESSAGE] = (_encoder, decoder) => {
        const auto = Boolean(decoding.readVarUint(decoder));
        const draft = Boolean(decoding.readVarUint(decoder));
        const ack = decoding.readVarUint(decoder);
        const seen = decoding.readVarUint(decoder);
        if (ack === 6) {
          finishPending(false);
          setDirty(true);
          quotaCb.current?.(true);
          notify("云存储空间不足，修改尚未保存。请清理回收站/旧版本或先导出副本。", true);
          return;
        }
        if (ack === 5) {
          confirmed = Math.max(confirmed, seen);
          setReady(true);
        }
        setAutomatic(auto);
        setDirty(draft || confirmed < sequence);
        if (ack && pending.current === ack) {
          finishPending(true);
          if (ack === saveCommand.save || ack === saveCommand.version) {
            quotaCb.current?.(false);
          }
          if (ack === saveCommand.version) setVersionCount((c) => c + 1);
          notify(
            ack === saveCommand.enable
              ? "已开启此文件的自动保存"
              : ack === saveCommand.disable
                ? "已关闭此文件的自动保存"
                : ack === saveCommand.version
                  ? "当前版本已保存"
                  : "修改已保存",
          );
        }
      };
      p.doc.on("update", update);
      p.on("sync", sync);
      p.on("connection-close", disconnected);
      return () => {
        p.doc.off("update", update);
        p.off("sync", sync);
        p.off("connection-close", disconnected);
        finishPending(false);
        active.current = null;
      };
    },
    [notify],
  );
  const run = useCallback(
    (command: Command): Promise<boolean> => {
      if (pending.current) return Promise.resolve(false);
      if (!active.current || !ready || !send(active.current, command)) {
        notify("连接恢复后即可保存", true);
        return Promise.resolve(false);
      }
      pending.current = command;
      setSaving(true);
      return new Promise<boolean>((resolve) => {
        pendingResolve.current = resolve;
      });
    },
    [notify, ready],
  );
  return { automatic, dirty, ready, saving, versionCount, bind, run };
}
