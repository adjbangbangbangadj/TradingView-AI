import type { PlaybookChunk, PlaybookDoc } from './types';

export const DEFAULT_CHUNK_MAX_CHARS = 480;
export const DEFAULT_CHUNK_MIN_CHARS = 120;

interface Section {
  path: string;
  body: string;
}

/**
 * Split raw Markdown into logical sections preserving heading hierarchy (#, ##, ###).
 */
function splitByHeadings(docTitle: string, markdown: string): Section[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const stack: Array<{ level: number; text: string }> = [];
  const sections: Section[] = [];
  let buffer: string[] = [];

  const currentPath = () => {
    const parts = [docTitle, ...stack.map((h) => h.text)];
    return parts.join(' > ');
  };

  const flush = () => {
    const body = buffer.join('\n').trim();
    if (body) {
      sections.push({ path: currentPath(), body });
    }
    buffer = [];
  };

  for (const line of lines) {
    const m = /^(#{1,3})\s+(.+?)\s*#*$/.exec(line);
    if (m) {
      flush();
      const level = m[1]!.length;
      const heading = m[2]!.trim();
      while (stack.length > 0 && stack.at(-1)!.level >= level) {
        stack.pop();
      }
      stack.push({ level, text: heading });
    } else {
      buffer.push(line);
    }
  }
  flush();

  if (sections.length === 0 && markdown.trim()) {
    sections.push({ path: docTitle, body: markdown.trim() });
  }
  return sections;
}

/**
 * Split a long section body on paragraph / line boundaries to stay within ~300–500 chars.
 */
function splitLongBody(body: string, maxChars: number): string[] {
  if (body.length <= maxChars) return [body];

  const paragraphs = body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let acc = '';

  const pushHardSplit = (text: string) => {
    const lines = text.split('\n');
    let lineAcc = '';
    for (const line of lines) {
      if (lineAcc && lineAcc.length + line.length + 1 > maxChars) {
        chunks.push(lineAcc.trim());
        lineAcc = '';
      }
      if (line.length > maxChars) {
        if (lineAcc) {
          chunks.push(lineAcc.trim());
          lineAcc = '';
        }
        for (let i = 0; i < line.length; i += maxChars) {
          chunks.push(line.slice(i, i + maxChars).trim());
        }
      } else {
        lineAcc = lineAcc ? `${lineAcc}\n${line}` : line;
      }
    }
    if (lineAcc.trim()) chunks.push(lineAcc.trim());
  };

  for (const p of paragraphs) {
    if (p.length > maxChars) {
      if (acc.trim()) {
        chunks.push(acc.trim());
        acc = '';
      }
      pushHardSplit(p);
      continue;
    }
    if (acc && acc.length + p.length + 2 > maxChars) {
      chunks.push(acc.trim());
      acc = p;
    } else {
      acc = acc ? `${acc}\n\n${p}` : p;
    }
  }
  if (acc.trim()) chunks.push(acc.trim());

  return chunks;
}

export function chunkPlaybookDoc(
  doc: Pick<PlaybookDoc, 'id' | 'title' | 'content'>,
  maxChars = DEFAULT_CHUNK_MAX_CHARS,
): PlaybookChunk[] {
  const cleanTitle = doc.title.replace(/\.(md|txt)$/i, '').trim() || '交易手册';
  const sections = splitByHeadings(cleanTitle, doc.content);
  const out: PlaybookChunk[] = [];
  let seq = 0;

  for (const sec of sections) {
    const pieces = splitLongBody(sec.body, maxChars);
    for (const content of pieces) {
      if (!content) continue;
      out.push({
        id: `${doc.id}#${++seq}`,
        docId: doc.id,
        docTitle: cleanTitle,
        sectionPath: sec.path,
        content,
      });
    }
  }
  return out;
}
