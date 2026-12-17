import { Component, type ReactNode } from "react";
import { ErrorNotice } from "./Feedback";

interface Props {
  resetKey: unknown;
  label: string;
  children: ReactNode;
}

// Contains a render crash to one column or the panel; a new result clears it.
export class ErrorBoundary extends Component<Props, { error: Error | null; key: unknown }> {
  state = { error: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: { error: Error | null; key: unknown }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <ErrorNotice title={`The ${this.props.label} could not show this result`} detail={this.state.error.message} />;
  }
}
