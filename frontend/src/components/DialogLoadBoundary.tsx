import { Component, type ReactNode } from "react"

export class DialogLoadBoundary extends Component<
  { label: string; onDismiss: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="dialog-load-error">
        <p role="alert">
          {this.props.label} couldn’t load. Refresh Veil to try again.
        </p>
        <button type="button" onClick={this.props.onDismiss}>
          Dismiss
        </button>
      </div>
    )
  }
}
