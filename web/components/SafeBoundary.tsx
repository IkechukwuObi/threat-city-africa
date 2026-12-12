'use client';

import { Component, type ReactNode } from 'react';

type Props = { label: string; children: ReactNode; backdrop?: ReactNode };
type State = { message: string | null };

// Keeps one failing part (the 3D globe, a panel) from blanking the whole page.
export default class SafeBoundary extends Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(err: unknown): State {
    return { message: err instanceof Error ? err.message : String(err) };
  }

  componentDidCatch(err: unknown) {
    console.error(`[threat-city] ${this.props.label} failed`, err);
  }

  render() {
    if (this.state.message !== null) {
      return (
        <>
          {this.props.backdrop}
          <div className="part-failed" role="status">
            <strong>{this.props.label}</strong> could not start here: {this.state.message}
          </div>
        </>
      );
    }
    return this.props.children;
  }
}
