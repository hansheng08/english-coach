// 履歷頁的畫面文字與格式化（`docs/design/screens/resume.md`）。文案集中在這裡：Designer 改字不影響邏輯（T-036 待 Designer）。
import type { PiiCounts, ResumeCategory } from '@english-coach/contracts';

export const TEXT = {
  back: '回首頁',
  title: '履歷與面試題',
  loading: '載入履歷中…',
  loadFailed: '讀不到履歷，請稍後再試。',
  retry: '重試',
  deletedTitle: '履歷已刪除',
  deletedBody: '原檔和解析文字都已從雲端刪除。',
  dropTitle: '上傳英文履歷',
  dropBody: 'PDF 或 DOCX。60 秒內產生至少 15 題面試題：自我介紹、行為題、技術題各至少 3 題，每題標出引用的經歷。',
  chooseFile: '選擇檔案',
  fileInputLabel: '選擇履歷檔案',
  onlyPdfDocx: '只能上傳 PDF 或 DOCX',
  unreadable: '這個檔案讀不出文字，換一個檔案再試',
  emptyRail: '晚上從內建面試題庫出題。上傳履歷後，晚上只出履歷題。',
  privacy: '履歷在這台裝置讀出文字，並移除電話、Email、地址後才送出。只供本人練習，隨時可以刪除。',
  processingEta: '約 60 秒內',
  processingStay: '請留在這一頁；完成後這裡會換成題目清單。',
  processingRail: '換新履歷時，新題目產生完成後才會取代舊的。',
  justSelected: '剛剛選取',
  steps: ['在這台裝置讀出文字', '移除電話、Email、地址', '產生面試題'],
  currentResume: '目前的履歷',
  replace: '換新履歷',
  remove: '刪除履歷',
  replaceNote: '換新履歷會取代舊的，舊題目不再出現。',
  noPii: '沒有找到電話、Email、地址',
  questionsHeading: '面試題',
  cited: '引用：',
  deleteTitle: '刪除履歷？',
  deleteBody: '會從雲端刪除履歷原檔和解析出的文字。之後產生的題目不再引用這份履歷。',
  deleteNote: '已經練過的紀錄會保留。沒有履歷時，晚上改從內建題庫出題。',
  deleteConfirm: '刪除履歷',
  deleting: '刪除中…',
  cancel: '取消',
  deleteFailed: '沒有刪除成功，再試一次。',
  generateFailedTitle: '面試題沒有產生',
  uploadFailedTitle: '檔案還沒上傳',
  keepOld: '舊的履歷與題目沒有變。',
  reupload: '重新上傳',
  settingsNone: '還沒上傳',
} as const;

export const CATEGORY_LABELS: Readonly<Record<ResumeCategory, string>> = {
  intro: '自我介紹',
  behavioral: '行為題',
  technical: '技術題',
};

/** 「已移除 2 支電話、1 個 Email」：只列計數 > 0 的類別；全 0 → 「沒有找到電話、Email、地址」（resume.md §4）。 */
export function formatPiiRemoved(c: PiiCounts): string {
  const parts: string[] = [];
  if (c.phone > 0) parts.push(`${String(c.phone)} 支電話`);
  if (c.email > 0) parts.push(`${String(c.email)} 個 Email`);
  if (c.address > 0) parts.push(`${String(c.address)} 個地址`);
  return parts.length === 0 ? TEXT.noPii : `已移除 ${parts.join('、')}`;
}

/** 主體與最後一個副檔名（含點）；沒有副檔名時副檔名是空字串。 */
export function splitFileName(name: string): { readonly base: string; readonly ext: string } {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? { base: name, ext: '' } : { base: name.slice(0, dot), ext: name.slice(dot) };
}

export function formatLabelOf(name: string): 'PDF' | 'DOCX' {
  return name.toLowerCase().endsWith('.docx') ? 'DOCX' : 'PDF';
}

/** 「11/20」（台北日期）。 */
export function formatMonthDay(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' }).formatToParts(new Date(iso));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}`;
}
