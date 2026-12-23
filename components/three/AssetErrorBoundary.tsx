'use client';

import { Component, type ReactNode } from 'react';

type Props = {
  fallback: ReactNode;
  /** Runs after a failed load, e.g. to drop the cached failure so the next mount fetches again. */
  onError: () => void;
  children: ReactNode;
};

/** Contains a failed model or environment load so the rest of the scene keeps rendering. */
export class AssetErrorBoundary extends Component<Props, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
