import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : 'An unexpected error occurred while rendering Linen.';
    return { hasError: true, message };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[Linen] Uncaught render error:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          width: '100vw',
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 32,
          background: 'var(--bg-canvas, #0C0A09)',
          color: 'var(--ink-primary, #F5F5F4)',
          fontFamily: 'var(--font-ui, -apple-system, BlinkMacSystemFont, sans-serif)',
        }}
      >
        <div
          style={{
            maxWidth: 420,
            width: '100%',
            padding: 24,
            borderRadius: 20,
            background: 'var(--bg-window, #110F0E)',
            border: '1px solid var(--border-subtle, #292624)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 600 }}>Something went wrong</div>
          <div
            style={{
              fontSize: 13,
              lineHeight: 1.5,
              color: 'var(--ink-secondary, #A8A29E)',
              wordBreak: 'break-word',
            }}
          >
            {this.state.message}
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                height: 36,
                padding: '0 16px',
                borderRadius: 12,
                border: 'none',
                background: 'var(--ink-primary, #F5F5F4)',
                color: 'var(--bg-canvas, #0C0A09)',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reload Linen
            </button>
          </div>
        </div>
      </div>
    );
  }
}
