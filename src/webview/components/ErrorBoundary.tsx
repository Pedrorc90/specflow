import { Component, type ReactNode } from 'react';

/** Keeps a failing view from blanking the whole webview: shows the error and offers the raw artifact tab instead. */
export class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="notice notice-err" role="alert">
        <strong>✕ Esta vista ha fallado al pintar el artefacto</strong>
        <pre>{this.state.error.message}</pre>
        {this.props.fallback}
      </div>
    );
  }
}
