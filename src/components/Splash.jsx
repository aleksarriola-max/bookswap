import Brand from './Brand';

export default function Splash({ error, onRetry, onSignOut }) {
  return <main className="min-h-screen grid place-items-center bg-ivory p-6">
    <div className="text-center space-y-5 max-w-sm">
      <Brand size="lg" />
      {error ? <>
        <p role="alert" className="alert-error text-left">{error}</p>
        <div className="flex gap-2 justify-center">
          <button className="btn-primary" onClick={onRetry}>Try again</button>
          {onSignOut && <button className="btn-ghost" onClick={() => onSignOut().catch(() => {})}>Log out</button>}
        </div>
      </> : <p className="text-paper-600 text-sm" role="status">Opening your bookshelf…</p>}
    </div>
  </main>;
}
