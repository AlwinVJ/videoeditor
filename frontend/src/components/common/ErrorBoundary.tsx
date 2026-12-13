import React from "react";
import { AlertTriangle, Home, RefreshCw } from "lucide-react";
import { Button } from "@/components/common/Button";
import { GENERIC_ERROR_MESSAGE, logDiagnosticError } from "@/utils/errors";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    logDiagnosticError("ErrorBoundary", error, {
      componentStack: errorInfo.componentStack ? "[captured]" : undefined,
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    if (window.location.pathname !== "/") {
      window.history.pushState({}, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[320px] items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-2xl border border-red-500/30 bg-[#141210] p-6 text-center shadow-lg">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/15 text-red-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h2 className="font-editorial text-2xl text-[#F2EEE8]">
              {this.props.fallbackTitle || "Something went wrong"}
            </h2>
            <p className="mt-1.5 text-sm text-[#A49B91]">{GENERIC_ERROR_MESSAGE}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Button variant="primary" size="sm" onClick={this.handleReset}>
                <RefreshCw className="h-3.5 w-3.5" />
                Try Again
              </Button>
              <Button variant="secondary" size="sm" onClick={this.handleGoHome}>
                <Home className="h-3.5 w-3.5" />
                Back to Dashboard
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
