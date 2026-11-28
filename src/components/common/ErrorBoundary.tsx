import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  componentName?: string;
  onBackToLobby?: () => void;
  backLabel?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  hasRetriedReset: boolean;
}

function isChunkLoadError(error: Error | null): boolean {
  if (!error) return false;
  const msg = String(error.message || '');
  return (
    error.name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|Loading CSS chunk|Unable to preload CSS|not a valid JavaScript MIME type/i.test(msg)
  );
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    hasRetriedReset: false
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`🚨 [ErrorBoundary caught in ${this.props.componentName || 'Component'}]:`, error, errorInfo);
  }

  public handleReset = () => {
    if (isChunkLoadError(this.state.error) || this.state.hasRetriedReset) {
      try {
        window.location.reload();
        return;
      } catch {
        // Fallback to state reset if reload fails in restricted context
      }
    }
    this.setState({ hasError: false, error: null, hasRetriedReset: true });
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) {
        return this.props.fallback;
      }

      return (
        <div style={{
          padding: '24px',
          margin: '16px auto',
          maxWidth: '400px',
          background: 'rgba(15, 23, 42, 0.95)',
          borderRadius: '16px',
          border: '1px solid rgba(239, 68, 68, 0.4)',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
          color: '#ffffff',
          textAlign: 'center',
          fontFamily: 'Inter, sans-serif'
        }}>
          <div style={{ fontSize: '2rem', marginBottom: '8px' }}>⚠️</div>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '0 0 8px 0', color: '#f87171' }}>
            Display Notice
          </h3>
          <p style={{ fontSize: '0.85rem', color: '#cbd5e1', margin: '0 0 16px 0', lineHeight: 1.4 }}>
            Something temporarily interrupted this view. Your balance and tickets remain 100% safe.
          </p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                padding: '10px 20px',
                backgroundColor: '#16a34a',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                fontWeight: 700,
                fontSize: '0.875rem',
                cursor: 'pointer'
              }}
            >
              🔄 Refresh View
            </button>
            {this.props.onBackToLobby && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, error: null, hasRetriedReset: false });
                  this.props.onBackToLobby?.();
                }}
                style={{
                  padding: '10px 16px',
                  backgroundColor: 'rgba(148, 163, 184, 0.16)',
                  color: '#e2e8f0',
                  border: '1px solid rgba(148, 163, 184, 0.35)',
                  borderRadius: '8px',
                  fontWeight: 600,
                  fontSize: '0.875rem',
                  cursor: 'pointer'
                }}
              >
                {this.props.backLabel || '← Back to Lobby'}
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
