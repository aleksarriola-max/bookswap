import Brand from './Brand';

export default function Splash({ error, onRetry, onSignOut }) {
  return <main className="min-h-screen grid place-items-center bg-ivory p-6">
    <div className="text-center space-y-5 max-w-sm">
      <Brand size="lg" />
      {error ? <>
        <p role="alert" className="alert-error text-left">{error}</p>
        <p className="text-xs text-paper-600">Any listing draft you started is saved on this device and will be here when BookSwap reconnects.</p>
        <div className="flex gap-2 justify-center">
          <button className="btn-primary" onClick={onRetry}>Try again</button>
          {onSignOut && <button className="btn-ghost" onClick={() => onSignOut().catch(() => {})}>Sign out</button>}
        </div>
      </> : <p className="text-paper-600 text-sm" role="status">Opening your bookshelf…</p>}
    </div>
  </main>;
}

// Shown when this deployment was built without its Supabase settings.
export function SetupRequired() {
  return <main className="min-h-screen grid place-items-center bg-ivory p-6">
    <div className="space-y-5 max-w-md">
      <Brand size="lg" />
      <div role="alert" className="alert-error space-y-2">
        <p className="font-semibold">BookSwap can’t connect to its database.</p>
        <p>This copy of the site was built without its Supabase settings, so accounts and listings are unavailable. Nothing has been lost.</p>
      </div>
      <div className="text-sm text-ink-700 space-y-2">
        <p className="font-medium">To fix it (site administrator):</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in the hosting environment (for example, Vercel → Settings → Environment Variables).</li>
          <li>Redeploy so the new build includes them.</li>
        </ol>
        <p className="text-paper-600">See the “Deploy” section of the README for details.</p>
      </div>
    </div>
  </main>;
}
