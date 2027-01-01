import { Bot, FilePlus2, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { GeneratedDraft } from "../agent/request";
import { GenerateFile } from "../agent/GenerateFile";
import type { Mode } from "../personal/store";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Doc } from "yjs";
import { loaders } from "./components";
import type { OfficeKind } from "../desktop-office/mount.mjs";
import type { FileType } from "../types";

const DocumentAgent = lazy(loaders.agent);

function supported(type: FileType): type is OfficeKind {
  return type === "word" || type === "sheet" || type === "slide" || type === "mind";
}

function desktopMounted(type: FileType): type is Exclude<OfficeKind, "word"> {
  return type === "sheet" || type === "slide" || type === "mind";
}

export type OfficeAgentBridge = {
  name: string;
  notify: (message: string) => void;
  openAgent: (prompt?: string) => void;
};

const OfficeAgentContext = createContext<OfficeAgentBridge | null>(null);

export function useOfficeAgent() {
  return useContext(OfficeAgentContext);
}

type Props = {
  team: string;
  parent: string | null;
  canCollaborate: boolean;
  mode: Mode;
  owner: string;
  type: FileType;
  doc: Doc;
  editable: boolean;
  name: string;
  notify: (message: string) => void;
  children: ReactNode;
};

export function OfficeTools({
  team,
  parent,
  canCollaborate,
  mode,
  owner,
  type,
  doc,
  editable,
  name,
  notify,
  children,
}: Props) {
  const navigate = useNavigate();
  const [generate, setGenerate] = useState<{ prompt: string; draft?: GeneratedDraft } | null>(null);
  const [fallback, setFallback] = useState(false);
  const [draft, setDraft] = useState<{ text: string } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef({ name, notify });
  latest.current = { name, notify };
  const useDesktopOffice = desktopMounted(type) && editable && !fallback;

  const bridge = useMemo<OfficeAgentBridge>(
    () => ({
      name,
      notify: (message: string) => latest.current.notify(message),
      openAgent: (prompt = "") => setDraft({ text: prompt }),
    }),
    [name],
  );

  useLayoutEffect(() => {
    if (!useDesktopOffice || !host.current) return;
    const target = host.current;
    let active = true;
    let dispose: (() => void) | undefined;
    void loaders
      .officeTools()
      .then(async ({ mountOffice }) => {
        if (!active) return;
        const cleanup = await mountOffice(
          target,
          doc,
          type,
          () => latest.current.name,
          (message) => latest.current.notify(message),
          (text) => setDraft({ text }),
        );
        if (active) dispose = cleanup;
        else cleanup();
      })
      .catch((error) => {
        if (!active) return;
        target.replaceChildren();
        setFallback(true);
        latest.current.notify(
          "桌面工具加载失败，已切换备用视图：" +
            (error instanceof Error ? error.message : String(error)),
        );
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [type, doc, useDesktopOffice]);

  if (type === "folder" || !team) return children;

  const generator = generate && (
    <GenerateFile
      initialPrompt={generate.prompt}
      preset={generate.draft}
      owner={owner}
      team={team}
      parent={parent}
      canCollaborate={canCollaborate}
      initialType={type}
      initialMode={mode}
      onClose={() => setGenerate(null)}
      onCreated={(file, warning) => {
        setGenerate(null);
        if (warning) notify(warning);
        navigate("/file/" + file.id);
      }}
    />
  );

  return (
    <OfficeAgentContext.Provider value={bridge}>
      <div className="office-tools-layout office-direct-desktop">
        {generator}
        <div className="office-with-agent">
          {useDesktopOffice ? (
            <div className="desktop-office">
              <div className="office-editor-body" ref={host} />
            </div>
          ) : (
            <div className="office-standard">{children}</div>
          )}
          {draft && supported(type) && (
            <Suspense fallback={<div role="status">正在打开 Agent…</div>}>
              <DocumentAgent
                key={owner}
                owner={owner}
                doc={doc}
                type={type}
                name={name}
                draft={draft}
                onGenerate={(prompt, nextDraft) => setGenerate({ prompt, draft: nextDraft })}
                close={() => setDraft(null)}
              />
            </Suspense>
          )}
        </div>
        {!draft && (
          <div className="office-floating-ai" role="group" aria-label="AI 助手工具">
            {supported(type) && editable && (
              <button
                type="button"
                className="floating-ai-btn primary"
                aria-label="文档 Agent"
                aria-expanded={false}
                title="打开文档 Agent"
                onClick={() => setDraft({ text: "" })}
              >
                <Bot size={15} aria-hidden="true" />
                <span>AI 助手</span>
              </button>
            )}
            <button
              type="button"
              className="floating-ai-btn"
              aria-label="Agent 生成文件"
              title="用 Agent 生成新文件"
              onClick={() => setGenerate({ prompt: "" })}
            >
              {supported(type) ? (
                <FilePlus2 size={15} aria-hidden="true" />
              ) : (
                <Sparkles size={15} aria-hidden="true" />
              )}
              <span>AI 生成</span>
            </button>
          </div>
        )}
      </div>
    </OfficeAgentContext.Provider>
  );
}
