export function PageLoading({ label }: { label: string }) {
  return (
    <div data-testid="page-loading" role="status" aria-busy="true" className="w-full py-8">
      <p className="sr-only">{label}</p>
      <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
        <div className="h-8 w-48 max-w-full rounded bg-muted" />
        <div className="h-5 w-full max-w-md rounded bg-muted" />
        <div className="h-64 w-full rounded-lg bg-muted" />
        <div className="h-5 w-2/3 rounded bg-muted" />
      </div>
    </div>
  )
}
