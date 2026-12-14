import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, ChevronDown, Brain, Check, X, Loader2, Copy } from 'lucide-react';
import { Avatar } from './Avatar';

type SearchText = { text: string; pattern?: RegExp };

function ranges(text: string, pattern?: RegExp) {
  if (!pattern) return [];
  return Array.from(text.matchAll(new RegExp(pattern.source, pattern.flags + 'g')), match => ({
    start: match.index, end: match.index + match[0].length,
  }));
}

function markedSlice(text: string, hits: ReturnType<typeof ranges>, offset = 0) {
  if (!hits.length) return text;
  const parts = [];
  let cursor = 0;
  for (const hit of hits) {
    const start = Math.max(0, hit.start - offset);
    const end = Math.min(text.length, hit.end - offset);
    if (end <= start) continue;
    parts.push(text.slice(cursor, start), <mark key={start}>{text.slice(start, end)}</mark>);
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts;
}

/** 极简 markdown：粗体、行内代码。 */
export function Inline({ text, pattern }: SearchText) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  const hits = ranges(text, pattern);
  let offset = 0;
  return <>{parts.map((part, i) => {
    const start = offset;
    offset += part.length;
    if (part.startsWith('**')) return <strong key={i}>{markedSlice(part.slice(2, -2), hits, start + 2)}</strong>;
    if (part.startsWith('`')) return <code key={i}>{markedSlice(part.slice(1, -1), hits, start + 1)}</code>;
    return <span key={i}>{markedSlice(part, hits, start)}</span>;
  })}</>;
}

function copyWithSelection(text: string) {
  const field = document.createElement('textarea');
  const focused = document.activeElement;
  field.className = 'msg-code-clipboard';
  field.value = text;
  document.body.appendChild(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('Clipboard write failed');
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}

function CodeBlock({ lines, language, pattern }: { lines: string[]; language?: string; pattern?: RegExp }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [copyLabel, setCopyLabel] = useState('copyCode');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const long = lines.length > 20;
  const revealMatch = long && !!pattern && lines.slice(8).some(line => pattern.test(line));
  const visible = long && !expanded && !revealMatch ? lines.slice(0, 8) : lines;

  async function copy() {
    const text = lines.join('\n');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        copyWithSelection(text);
      }
      window.clearTimeout(timer.current);
      setCopyLabel('codeCopied');
      timer.current = window.setTimeout(() => setCopyLabel('copyCode'), 1500);
    } catch {
      window.clearTimeout(timer.current);
      setCopyLabel('codeCopyFailed');
    }
  }

  return (
    <div className="msg-code">
      <div className="msg-code-head">
        {language && <span className="msg-code-lang">{language}</span>}
        <button type="button" onClick={copy} aria-live="polite">
          <Copy size={13} aria-hidden="true" />{t(copyLabel)}
        </button>
      </div>
      <pre>{markedSlice(visible.join('\n'), ranges(visible.join('\n'), pattern))}</pre>
      {long && !revealMatch && <button type="button" className="msg-code-fold" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>
        {t(expanded ? 'codeCollapse' : 'codeExpand', { n: lines.length })}
      </button>}
    </div>
  );
}

const listMarker = /^( *)([-*•]|\d{1,9}\.)\s+(.*)$/;

// Consume adjacent siblings and attach indented lists to the preceding item.
function readList(lines: string[], start: number, first: RegExpExecArray, pattern?: RegExp) {
  const indent = first[1].length;
  const ordered = first[2].endsWith('.');
  const items: ReactNode[] = [];
  let cursor = start;
  while (cursor < lines.length) {
    const match = listMarker.exec(lines[cursor]);
    if (!match || match[1].length !== indent || match[2].endsWith('.') !== ordered) break;
    const key = cursor++;
    const children: ReactNode[] = [];
    let next = listMarker.exec(lines[cursor] ?? '');
    while (next && next[1].length >= indent + 2) {
      const child = readList(lines, cursor, next, pattern);
      children.push(child.node);
      cursor = child.end;
      next = listMarker.exec(lines[cursor] ?? '');
    }
    items.push(<li key={key}><Inline text={match[3]} pattern={pattern} />{children}</li>);
  }
  const node = ordered ? <ol key={start} start={parseInt(first[2], 10)}>{items}</ol> : <ul key={start}>{items}</ul>;
  return { node, end: cursor };
}

export function Blocks({ text, pattern }: SearchText) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const key = i;
    const line = lines[i++].trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('```')) {
      const start = i;
      while (i < lines.length && !lines[i].startsWith('```')) i++;
      blocks.push(<CodeBlock key={key} lines={lines.slice(start, i)} language={line.slice(3).trim().split(/\s+/, 1)[0]} pattern={pattern} />);
      i++;
      continue;
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    const list = listMarker.exec(line);
    if (heading) {
      const Heading = (['h1', 'h2', 'h3', 'h4'] as const)[heading[1].length - 1];
      blocks.push(<Heading className="msg-h" key={key}><Inline text={heading[2]} pattern={pattern} /></Heading>);
    } else if (/^(?:-{3,}|\*{3,})$/.test(line)) {
      blocks.push(<hr key={key} />);
    } else if (line.startsWith('>')) {
      const paragraphs = [];
      for (let j = key; j < lines.length && lines[j].startsWith('>'); j++) {
        paragraphs.push(<p key={j}><Inline text={lines[j].replace(/^> ?/, '')} pattern={pattern} /></p>);
        i = j + 1;
      }
      blocks.push(<blockquote key={key}>{paragraphs}</blockquote>);
    } else if (list) {
      const result = readList(lines, key, list, pattern);
      blocks.push(result.node);
      i = result.end;
    } else if (/^\*\*[^*]+\*\*[:：]?$/.test(line.trim())) {
      blocks.push(<h4 key={key} className="msg-h"><Inline text={line.trim().replace(/[:：]$/, '')} pattern={pattern} /></h4>);
    } else {
      blocks.push(<p key={key}><Inline text={line} pattern={pattern} /></p>);
    }
  }
  return <>{blocks}</>;
}

export type ToolPart = {
  id: string; name: string; args: string; argsPreview: string;
  result: string; status: 'running' | 'done' | 'error'; isError?: boolean; ms?: number;
};
export type Turn = { thinking: string; tools: ToolPart[]; text: string };

export function ToolLine({ tp }: { tp: ToolPart }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const icon = tp.status === 'running'
    ? <Loader2 size={12} className="spin" />
    : tp.isError ? <X size={12} className="err" /> : <Check size={12} className="ok" />;
  return (
    <div className={`tool-line${tp.isError ? ' is-error' : ''}`}>
      <button className="tool-line-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="tool-ico">{icon}</span>
        <span className="tool-name">{tp.name}</span>
        <span className="tool-args">{tp.argsPreview}</span>
        {tp.ms != null && <span className="tool-ms">{t('milliseconds', { ms: tp.ms })}</span>}
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {open && (
        <div className="tool-line-body">
          {tp.args && <><div className="tool-k">{t('toolArgs')}</div><pre>{tp.args}</pre></>}
          {tp.result && <><div className="tool-k">{t('toolResult')}</div><pre>{tp.result}</pre></>}
        </div>
      )}
    </div>
  );
}

/** 一轮回答：过程（思考 + 工具）折叠在上，最终回答在下 */
export function AssistantTurn({ turn, meta, streaming, collapseProcess = false, pattern, current }: { collapseProcess?: boolean; pattern?: RegExp; current?: boolean; turn: Turn; meta?: any; streaming: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(streaming && !collapseProcess);
  const prev = useRef(streaming);
  useEffect(() => {
    if (prev.current && !streaming) setOpen(false);
    prev.current = streaming;
  }, [streaming]);

  const steps = (turn.thinking ? 1 : 0) + turn.tools.length;
  const running = turn.tools.some((x) => x.status === 'running');
  const thinkingLive = streaming && !turn.text;

  // 发出去到第一个 token 之间：什么都不渲染会让用户以为卡死。给一个"正在想"的指示。
  if (steps === 0 && !turn.text) {
    if (!streaming) return null;
    return (
      <div className="message assistant-reply" data-search-current={current || undefined}>
        {meta ? <Avatar assistant={meta} small={false} /> : null}
        <div className="message-body">
          <div className="pending"><i /><i /><i /></div>
        </div>
      </div>
    );
  }

  return (
    <div className="message assistant-reply" data-search-current={current || undefined}>
      {meta ? <Avatar assistant={meta} small={false} /> : null}
      <div className="message-body">
        {steps > 0 && (
          <div className={`process${open ? ' open' : ''}`}>
            <button className="process-head" onClick={() => setOpen(!open)} aria-expanded={open}>
              {running || thinkingLive ? <Loader2 size={12} className="spin" /> : <Brain size={12} />}
              <span>
                {turn.thinking ? t('thoughtFor') : ''}
                {turn.thinking && turn.tools.length ? ' · ' : ''}
                {turn.tools.length ? t('toolSteps', { n: turn.tools.length }) : ''}
              </span>
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            {open && (
              <div className="process-body">
                {turn.thinking && (
                  <div className="thinking">
                    <div className="thinking-k"><Brain size={11} /> {t('thinking')}</div>
                    <div className="thinking-t" role="region" aria-label={t('thinking')} tabIndex={0}><Inline text={turn.thinking} /></div>
                  </div>
                )}
                {turn.tools.map((tp) => <ToolLine key={tp.id} tp={tp} />)}
              </div>
            )}
          </div>
        )}
        {turn.text && (
          <div className="message-text-wrap">
            <div className="message-text"><Blocks pattern={pattern} text={turn.text} /></div>
            {!streaming && (
              <button
                className="msg-copy"
                title={t('copyMessage')} aria-label={t('copyMessage')}
                onClick={async () => { try { await navigator.clipboard.writeText(turn.text); } catch { /* 权限被拒就算了 */ } }}
              ><Copy size={13} /></button>
            )}
          </div>
        )}
        {streaming && <span className="caret" />}
      </div>
    </div>
  );
}

/** 用户气泡 */
export function Mine({ text, pattern, current }: SearchText & { current?: boolean }) {
  return <div className="mine" data-search-current={current || undefined}><div className="bubble">{markedSlice(text, ranges(text, pattern))}</div></div>;
}

/** 助手一条纯文本消息（无过程） */
export function PlainAssistant({ text, meta, pattern, current }: SearchText & { meta?: any; current?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="message assistant-reply" data-search-current={current || undefined}>
      {meta ? <Avatar assistant={meta} small={false} /> : null}
      <div className="message-body">
        <div className="message-text-wrap">
          <div className="message-text"><Blocks pattern={pattern} text={text} /></div>
          <button className="msg-copy" title={t('copyMessage')} aria-label={t('copyMessage')}
            onClick={async () => { try { await navigator.clipboard.writeText(text); } catch { /* ignore */ } }}>
            <Copy size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
