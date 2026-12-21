import {Component, type ErrorInfo, type ReactNode} from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {hasError: false};

  static getDerivedStateFromError(): State {
    return {hasError: true};
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Jayraj Notebook error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full items-center justify-center bg-[#e6eaef] p-6">
          <div className="w-full max-w-md rounded-xl bg-white p-6 text-center shadow-lg">
            <h1 className="text-lg font-semibold text-slate-900">Something went wrong</h1>
            <p className="mt-2 text-sm text-slate-600">
              Your pages saved on this device are safe. Reload the app to continue writing.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex items-center justify-center rounded-lg bg-[#1E293B] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#334155] cursor-pointer"
            >
              Reload notebook
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
