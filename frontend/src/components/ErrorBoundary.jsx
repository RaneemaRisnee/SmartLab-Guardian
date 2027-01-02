import { Component } from 'react';

/**
 * Catches a crash inside one page so the sidebar and the rest of the app keep
 * working, and tells the user what to do instead of leaving a blank screen.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('Page error:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page-content">
        <div className="card card-pad" style={{ maxWidth: 520 }}>
          <h3 style={{ marginTop: 0 }}>This page could not be shown</h3>
          <p className="text-muted">
            Something went wrong while drawing this page. Your data is safe. Reload the page, or open another page from the menu.
          </p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      </div>
    );
  }
}
