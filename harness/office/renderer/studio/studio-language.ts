import { localizeInterface } from "./studio-locale";
import common from "./translations.json";

// The menu and workbench dictionary mirrors the web app. Shell and device
// actions are specific to Harness. Data entered by users is never a label.
const device: Record<string, [string,string,string]> = {
  "继续编辑": ["Keep editing","繼續編輯","編集を続ける"],
  "放弃修改并关闭": ["Discard and close","捨棄變更並關閉","変更を破棄して閉じる"],
  "当前云端文档还有未保存的修改。确定放弃这些修改并关闭窗口吗？": ["This cloud document has unsaved changes. Discard them and close the window?","目前的雲端文件還有未儲存的變更。確定要捨棄這些變更並關閉視窗嗎？","このクラウド文書に未保存の変更があります。変更を破棄してウィンドウを閉じますか？"],
  "外观设置": ["Appearance", "外觀設定", "外観設定"],
  "关闭外观设置": ["Close appearance settings","關閉外觀設定","外観設定を閉じる"],
  "设置": ["Settings","設定","設定"],
  "页面配色": ["Theme","頁面配色","配色"],
  "切换语言": ["Change language","切換語言","言語を切り替え"],
  "语言": ["Language","語言","言語"],
  "本地工作区": ["Local workspace","本機工作區","ローカル作業スペース"],
  "文档、表格、演示、导图、白板与 Python，离线也能创作。": ["Create documents, sheets, slides, mind maps, whiteboards and Python scripts offline.","文件、試算表、簡報、心智圖、白板與 Python，離線也能創作。","オフラインでも文書、表、スライド、マップ、ホワイトボード、Python を編集できます。"],
  "选择上方的文件类型，或将本机文件拖到这里。": ["Choose a file type above or drag a file here.","選擇上方的檔案類型，或將本機檔案拖到這裡。","上の種類から選ぶか、ファイルをここにドラッグしてください。"],
  "开始你的第一个文档": ["Create your first document","建立第一份文件","最初の文書を作成"],
  "试试其他关键词或文件类型。": ["Try a different keyword or file type.","試試其他關鍵字或檔案類型。","別のキーワードやファイルの種類をお試しください。"],
  "没有符合条件的文件": ["No matching files","找不到符合條件的檔案","該当するファイルがありません"],
  "点击文件旁的星标，即可在这里找到它。": ["Star a file to see it here.","按一下檔案旁的星號即可在此找到它。","ファイルに星を付けるとここに表示されます。"],
  "移入回收站的文件可以在这里恢复。": ["You can restore deleted files here.","可在這裡還原已刪除的檔案。","削除したファイルをここで復元できます。"],
  "文件夹为空": ["Empty folder","資料夾是空的","空のフォルダ"],
  "回收站为空": ["Trash is empty","垃圾桶是空的","ゴミ箱は空です"],
  "展开导航菜单": ["Open navigation","展開導覽選單","ナビゲーションを開く"],
  "收起导航菜单": ["Close navigation","收合導覽選單","ナビゲーションを閉じる"],
  "返回全部文件": ["Back to files","回到全部檔案","ファイルに戻る"],
  "文件范围": ["File location","檔案範圍","保存場所"],
  "全部位置": ["All locations","所有位置","すべての場所"],
  "上传到云端或团队": ["Upload to cloud or team","上傳到雲端或團隊","クラウドまたはチームにアップロード"],
  "保存到本机": ["Save locally","儲存至本機","ローカルに保存"],
  "文档列表": ["Files","文件清單","ファイル一覧"],
  "文档版本": ["Versions","文件版本","バージョン"],
  "文件模板": ["Templates","檔案範本","テンプレート"],
  "保存当前版本": ["Save version","儲存目前版本","現在の版を保存"],
  "版本名称": ["Version name","版本名稱","バージョン名"],
  "评论内容": ["Write a comment","留言內容","コメントを入力"],
  "发表评论": ["Post comment","發表留言","コメントを投稿"],
  "评论与讨论": ["Comments","留言與討論","コメントと議論"],
  "暂无评论": ["No comments yet","尚無留言","コメントはありません"],
  "标记解决": ["Resolve","標記為已解決","解決済みにする"],
  "重新打开": ["Reopen","重新開啟","再開"],
  "刷新评论": ["Refresh comments","重新整理留言","コメントを更新"],
  "编辑评论": ["Edit comment","編輯留言","コメントを編集"],
  "删除评论": ["Delete comment","刪除留言","コメントを削除"],
  "编辑评论内容": ["Edit comment","編輯留言內容","コメントを編集"],
  "目标文件夹": ["Destination","目標資料夾","移動先フォルダ"],
  "文件夹名称": ["Folder name","資料夾名稱","フォルダ名"],
  "输入文件夹名称": ["Enter a folder name","輸入資料夾名稱","フォルダ名を入力"],
  "创建文件夹": ["Create folder","建立資料夾","フォルダを作成"],
  "新名称": ["New name","新名稱","新しい名前"],
  "Word 文档": ["Word document","Word 文件","Word 文書"],
  "Excel 工作簿": ["Excel workbook","Excel 活頁簿","Excel ブック"],
  "PPT 演示文稿": ["PowerPoint slides","PPT 簡報","PPT スライド"],
  "Python 脚本": ["Python script","Python 指令碼","Python スクリプト"],
  "本地文件": ["Local files","本機檔案","ローカルファイル"],
  "保存到服务器": ["Save to server","儲存至伺服器","サーバーに保存"],
  "另存到本地": ["Save a copy","另存到本機","ローカルに保存"],
  "返回团队文件": ["Back to team files","回到團隊檔案","チームファイルに戻る"],
  "返回本地文件": ["Back to local files","回到本機檔案","ローカルに戻る"],
  "切换团队": ["Switch team","切換團隊","チーム切り替え"],
  "团队管理": ["Manage team","團隊管理","チーム管理"],
  "刷新文件": ["Refresh","重新整理","更新"],
  "文件库": ["File library","檔案庫","ファイル一覧"],
  "编辑个人资料": ["Edit profile","編輯個人資料","プロフィールを編集"],
  "退出账号": ["Sign out","登出帳號","ログアウト"],
  "我的云存储": ["Cloud storage","我的雲端儲存空間","クラウド容量"],
  "搜索当前分类…": ["Search this view…","搜尋目前分類…","この分類を検索…"],
  "会话": ["Chats","對話","チャット"],
  "新建会话": ["New chat","新增對話","新規チャット"],
  "AI 对话": ["AI chat","AI 對話","AI チャット"],
  "AI 生成文件": ["Create with AI","AI 產生檔案","AI で作成"],
  "下载": ["Download","下載","ダウンロード"],
  "运行设置和请求日志": ["Run settings and logs","執行設定和請求記錄","実行設定とログ"],
  "运行": ["Run","執行","実行"],
  "程序输入": ["Program input","程式輸入","プログラム入力"],
  "运行结果": ["Output","執行結果","実行結果"],
  "文件名称": ["File name","檔案名稱","ファイル名"],
  "保存中…": ["Saving…","正在儲存…","保存中…"],
  "已保存": ["Saved","已儲存","保存済み"],
  "保存失败": ["Save failed","儲存失敗","保存失敗"],
  "文件类型": ["File type","檔案類型","ファイルの種類"],
  "导出": ["Export","匯出","エクスポート"],
  "上传": ["Upload","上傳","アップロード"]
};
const key = "togedoc-lang";
const languages = ["en","zh-TW","ja"];
const picker = document.querySelector<HTMLSelectElement>("#studio-language");
const skip = [
  "#project-select", "#project-path", "#messages", "#sessions", "#chat-document-name",
  ".team-file", ".team-people", ".team-account-name", ".team-avatar", ".team-material",
  ".folder-up", ".office-title", ".library-identity", ".slide-mini", ".slide-canvas",
  ".team-readonly", ".team-viewer", ".word-outline-items", ".office-version-name",
  ".office-revision", ".python-output", ".office-file-open", ".studio-language-setting option",
  "[data-hex]", ".office-projection", ".team-version-body", ".office-preview", ".agent-content",
  ".chat-message", ".agent-message", ".message-content", ".user-message", ".session-title"
].join(",");
let dispose: (()=>void) | undefined;
function setLanguage(code: string) {
  dispose?.();
  const index = languages.indexOf(code);
  const language = index >= 0 ? code : "zh-CN";
  document.documentElement.lang = language;
  document.documentElement.dataset.lang = language;
  if (picker) picker.value = language;
  const translations = common[language as keyof typeof common] as Record<string,string> | undefined;
  dispose = localizeInterface(document.body, language, (text, el) => {
    const term = text.trim();
    if (!term || !translations) return null;
    if (term === "收藏" && el.closest(".studio-commands") && language === "en") return "Star";
    const label = device[term]?.[index] || (Object.hasOwn(translations,term) && translations[term]);
    if (label) return text.replace(term,()=>label);
    if (term.startsWith("导出 ")) return text.replace("导出",device["导出"][index]);
    if (term.startsWith("新建") && device[term.slice(2)])
      return [()=>"New " + device[term.slice(2)][0], ()=>"新增"+device[term.slice(2)][1], ()=>device[term.slice(2)][2]+"を作成"][index]();
    return null;
  },skip);
}
if (picker) picker.addEventListener("change", () => {
  setLanguage(picker.value);
  try { localStorage.setItem(key,picker.value); } catch { /* Keep the current window in the chosen language. */ }
});
window.addEventListener("storage", e => { if (e.key === key) setLanguage(e.newValue || "zh-CN"); });
let initial = "zh-CN";
try { initial = localStorage.getItem(key) || initial; } catch { /* Browser storage may be disabled. */ }
setLanguage(initial);
