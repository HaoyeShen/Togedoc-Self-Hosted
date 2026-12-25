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
) {
  const active = useRef<WebsocketProvider | null>(null);
  const pending = useRef<Command | null>(null);
  const [automatic, setAutomatic] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [versionCount, setVersionCount] = useState(0);
  const bind = useCallback(
    (p: WebsocketProvider) => {
      active.current = p;
      pending.current = null;
      setAutomatic(false);
      setDirty(false);
      setReady(false);
      setSaving(false);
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
        pending.current = null;
        setSaving(false);
      }
      p.messageHandlers[SAVE_MESSAGE] = (_encoder, decoder) => {
        const auto = Boolean(decoding.readVarUint(decoder));
        const draft = Boolean(decoding.readVarUint(decoder));
        const ack = decoding.readVarUint(decoder);
        const seen = decoding.readVarUint(decoder);
        if (ack === 6) {
          pending.current = null;
          setSaving(false);
          setDirty(true);
          notify("云存储空间不足，修改尚未保存。请先导出副本或联系管理员。", true);
          return;
        }
        if (ack === 5) {
          confirmed = Math.max(confirmed, seen);
          setReady(true);
        }
        setAutomatic(auto);
        setDirty(draft || confirmed < sequence);
        if (ack && pending.current === ack) {
          pending.current = null;
          setSaving(false);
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
        active.current = null;
      };
    },
    [notify],
  );
  const run = useCallback(
    (command: Command) => {
      if (pending.current) return;
      if (!active.current || !ready || !send(active.current, command)) {
        notify("连接恢复后即可保存", true);
        return;
      }
      pending.current = command;
      setSaving(true);
    },
    [notify, ready],
  );
  return { automatic, dirty, ready, saving, versionCount, bind, run };
}
