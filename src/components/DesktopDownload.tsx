import { useEffect, useRef, useState } from "react";
import { Download, Laptop } from "lucide-react";
import { api, copy } from "../api";
import { Modal } from "./UI";

const platforms = {
  "mac-pkg": "macOS · PKG", "windows-exe": "Windows x64", linux: "Linux x64 · DEB",
  "linux-arm64": "Linux ARM64 · DEB", mac: "Community · macOS", windows: "Community · Windows",
};
type Platform = keyof typeof platforms;
type Packages = Partial<Record<Platform, string>>;

export default function DesktopDownload({ onStart }: { onStart?: () => void }) {
  const [open, setOpen] = useState(false);
  const [packages, setPackages] = useState<Packages | null>(null);
  const [notice, setNotice] = useState("");
  const timer = useRef<number | undefined>(undefined);

  function close() {
    window.clearTimeout(timer.current);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api<Packages>("/desktop-packages", { signal: controller.signal })
      .then(setPackages)
      .catch(() => { if (!controller.signal.aborted) setPackages({}); });
    return () => {
      controller.abort();
      window.clearTimeout(timer.current);
    };
  }, [open]);

  function launch(community = false) {
    const id = crypto.randomUUID();
    const start = Date.now();
    window.clearTimeout(timer.current);
    setNotice("正在打开 Harness…");
    location.assign((community ? "togedoc-community" : "togedoc") + "://open/" + id + "?site=" + encodeURIComponent(location.origin));
    async function check() {
      try {
        const status = await api<{opened: boolean}>("/desktop-launch/" + id);
        if (status.opened) {
          close();
          return;
        }
      } catch { /* The installed client can still be opened manually. */ }
      if (Date.now() - start > 7500) {
        setNotice("首次使用，请在 Harness 的「团队空间」中填写本站地址。");
        return;
      }
      timer.current = window.setTimeout(check, 900);
    }
    timer.current = window.setTimeout(check, 600);
  }

  const system = /Windows/i.test(navigator.userAgent) ? "windows" : /Linux/i.test(navigator.userAgent) ? "linux" : "mac";
  const available = (Object.keys(platforms) as Platform[]).filter(key => packages?.[key]);
  return <>
    <button type="button" className="secondary local-connect-button" aria-label="下载本地版" onClick={() => {
      onStart?.(); setNotice(""); setPackages(null); setOpen(true);
    }}><Laptop size={16}/><span>下载本地版</span></button>
    {open && <Modal title="Togedoc Harness" onClose={close}>
      <label className="desktop-site">本站地址<input readOnly value={location.origin} onFocus={e => e.target.select()}/></label>
      <div className="desktop-download-options">
        <button className="primary" type="button" onClick={()=>launch()}>打开已安装的本地版</button>
        <button className="secondary" type="button" onClick={()=>launch(true)}>打开 Community 版</button>
        <button className="secondary" type="button" onClick={() => {
          void copy(location.origin).then(() => setNotice("已复制本站地址")).catch(() => setNotice("请手动复制上方地址"));
        }}>复制地址</button>
        {available.sort((a,b) => Number(b.startsWith(system)) - Number(a.startsWith(system))).map(key =>
          <a key={key} className="secondary" href={"/api/desktop-packages/" + key} download={packages?.[key]}>
            <Download size={16}/>{platforms[key]} 安装包
          </a>)}
      </div>
      <p role="status">{notice || (packages && !available.length ? "请向本站管理员获取安装包。" : "")}</p>
    </Modal>}
  </>;
}
