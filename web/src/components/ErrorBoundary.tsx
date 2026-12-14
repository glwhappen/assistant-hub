import i18n from '../i18n';
import { Component, ErrorInfo, ReactNode } from 'react';

/**
 * 渲染错误边界：任何组件抛异常时，至少给用户一个能理解的页面和刷新入口，
 * 而不是整页白屏（之前 assistants 为空时就是这样整页白掉的）。
 *
 * 注意：ErrorBoundary 只接渲染期异常；异步/事件里的错误还得自己在 catch 里处理。
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 留一条可复制的现场，方便报告问题
    console.error('[assistant-hub] render crash', error, info.componentStack);
  }

  render() {
    const t = i18n.t.bind(i18n);
    if (!this.state.error) return this.props.children;
    return (
      <div className="app-loadfail">
        <div className="alf-card">
          <b>{t('renderError')}</b>
          <p className="mono-sm">{String(this.state.error.message || this.state.error)}</p>
          <p className="hint">{t('renderHint')}</p>
          <button className="btn primary" onClick={() => location.reload()}>{t('refresh')}</button>
        </div>
      </div>
    );
  }
}
