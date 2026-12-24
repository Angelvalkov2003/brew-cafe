"use client";

export function PrintButton({ disabled }: { disabled: boolean }) {
  return <button type="button" className="btn" disabled={disabled} onClick={() => window.print()}>Отпечатай</button>;
}
