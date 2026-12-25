addEventListener("message", function setup(event) {
  if (event.source !== parent || !event.ports[0]) return;
  removeEventListener("message", setup);
  const port = event.ports[0];
  const url = URL.createObjectURL(new Blob([event.data.engine], {type:"text/javascript"}));
  const worker = new Worker(url);
  const close = () => { worker.terminate(); URL.revokeObjectURL(url); };
  worker.onmessage = e => {
    port.postMessage(e.data);
    if (e.data.kind === "done" || e.data.kind === "error") close();
  };
  worker.onerror = e => { e.preventDefault(); port.postMessage({kind:"error",text:"浏览器无法启动 Python 运行环境。"}); close(); };
  addEventListener("pagehide", close, {once:true});
  worker.postMessage(event.data.job);
});
