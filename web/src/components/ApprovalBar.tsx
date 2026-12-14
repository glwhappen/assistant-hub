import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PendingApproval } from '../api';

export function ApprovalBar({ item, name, seconds, onDecision }: {
  item: PendingApproval; name: string; seconds: number;
  onDecision: (decision: 'allow' | 'deny') => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const long = item.command.length > 120 || item.command.split('\n').length > 3;
  return <section aria-labelledby="approval-title" style={{
    background: 'var(--card)', borderInlineStart: '4px solid var(--danger)', padding: '8px 14px',
    maxHeight: '45dvh', overflowY: 'auto', overflowWrap: 'anywhere',
  }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
      <strong id="approval-title">{t('approval.title', { name })}</strong>
      <span role="timer">{t('approval.remaining', { seconds })}</span>
    </div>
    <code style={{ display: 'block', whiteSpace: 'pre-wrap', marginBlock: 4 }}>
      {long && !expanded ? item.command.slice(0, 120).split('\n').slice(0, 3).join('\n') + '…' : item.command}
    </code>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {long && <button className="btn" style={{ minHeight: 40 }} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{t(expanded ? 'approval.collapse' : 'approval.expand')}</button>}
      <button className="btn primary" style={{ minHeight: 40 }} onClick={() => onDecision('allow')}>{t('approval.allow')}</button>
      <button className="btn" style={{ minHeight: 40 }} onClick={() => onDecision('deny')}>{t('approval.deny')}</button>
    </div>
  </section>;
}
