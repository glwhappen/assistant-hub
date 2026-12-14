import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronUp, ChevronDown, X } from 'lucide-react';
import type { ChatMessage } from '../api';

export function useChatSearch(chat: RefObject<HTMLElement | null>, messages: ChatMessage[], liveText: string, slug: string, topic: string | null) {
  const [query, setQuery] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const pattern = useMemo(() => query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu') : undefined, [query]);
  const hits = useMemo(() => {
    if (!pattern) return [];
    const found = messages.flatMap((msg, i) => pattern.test(msg.turn?.text ?? msg.text) ? [i] : []);
    if (pattern.test(liveText)) found.push(messages.length);
    return found;
  }, [messages, liveText, pattern]);
  const position = Math.min(index, hits.length - 1);
  const active = hits[position];

  function open(trigger: HTMLElement | null) {
    if (query === null) previousFocus.current = trigger;
    setQuery(value => value ?? '');
    input.current?.focus();
    input.current?.select();
  }

  function close() {
    setQuery(null);
    setIndex(0);
    previousFocus.current?.focus({ preventScroll: true });
  }
  useEffect(() => { setQuery(null); setIndex(0); }, [slug, topic]);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (!chat.current?.getClientRects().length || document.querySelector('dialog[open]')) return;
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        open(document.activeElement instanceof HTMLElement ? document.activeElement : null);
      } else if (event.key === 'Escape' && query !== null) {
        event.preventDefault();
        close();
      }
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [chat, query]);
  useEffect(() => {
    if (active === undefined) return;
    const row = chat.current?.querySelector('[data-search-current="true"]');
    (row?.querySelector('mark') ?? row)?.scrollIntoView({ block: 'center' });
  }, [chat, active, pattern]);
  return { query, pattern, active, input, count: hits.length, position, open, close,
    change(value: string) { setQuery(value); setIndex(0); },
    move(delta: number) { if (hits.length) setIndex((position + delta + hits.length) % hits.length); },
  };
}

export function ChatSearch({ search }: { search: ReturnType<typeof useChatSearch> }) {
  const { t } = useTranslation();
  return <div className="chat-search" role="search" aria-label={t('search.placeholder')}>
    <input ref={search.input} autoFocus type="text" value={search.query ?? ''}
      placeholder={t('search.placeholder')} aria-label={t('search.placeholder')}
      onChange={e => search.change(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) search.move(e.shiftKey ? -1 : 1); }} />
    <span role="status">{search.query && (search.count
      ? t('search.count', { n: search.count, position: search.position + 1 })
      : t('search.none'))}</span>
    <button className="icon-btn" disabled={search.count < 2} aria-label={t('search.prev')} title={t('search.prev')} onClick={() => search.move(-1)}><ChevronUp size={16}/></button>
    <button className="icon-btn" disabled={search.count < 2} aria-label={t('search.next')} title={t('search.next')} onClick={() => search.move(1)}><ChevronDown size={16}/></button>
    <button className="icon-btn" aria-label={t('search.close')} title={t('search.close')} onClick={search.close}><X size={16}/></button>
  </div>;
}
