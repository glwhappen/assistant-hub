import { AlertCircle } from 'lucide-react';

export function ErrorState({ title, description, action, onAction }: { title: string; description: string; action: string; onAction: () => void }) {
  return <div className="error-state"><AlertCircle size={22} aria-hidden="true" /><div><h2>{title}</h2><p>{description}</p><button className="btn" onClick={onAction}>{action}</button></div></div>;
}
