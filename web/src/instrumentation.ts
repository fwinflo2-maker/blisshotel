export async function register() {
  // Le test doit englober l'import : il écarte le runtime edge à la compilation.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { closeOverdueSiestas } = await import('./server/stay-checkout');
    setInterval(() => { void closeOverdueSiestas(); }, 60_000).unref();
  }
}
