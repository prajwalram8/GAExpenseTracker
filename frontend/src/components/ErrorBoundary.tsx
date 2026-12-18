import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BRAND } from '../brand';
import { PledgeLogo } from './PledgeLogo';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`${BRAND.name} ErrorBoundary caught:`, error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="app-shell">
          <main className="main-container">
            <div className="surface surface-pad" role="alert">
              <div style={{ marginBottom: 16 }}>
                <PledgeLogo />
              </div>
              <h1 className="page-title" style={{ marginBottom: 8 }}>
                Something went wrong
              </h1>
              <p className="page-lead" style={{ marginBottom: 16 }}>
                {this.state.message}
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.reload();
                }}
              >
                Reload Application
              </button>
            </div>
          </main>
        </div>
      );
    }
    return this.props.children;
  }
}
