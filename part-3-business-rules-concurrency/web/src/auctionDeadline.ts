// Anchor the countdown to the API time and measure elapsed time locally.
export function watchDeadline(remainingMs: number, tick: () => void, visible: () => void) {
  const countdown = window.setInterval(tick, 1000);
  const deadline = window.setTimeout(tick, Math.min(Math.ceil(remainingMs), 2_147_483_647));
  function onVisibilityChange() {
    if (document.visibilityState !== 'visible') return;
    tick();
    visible();
  }
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    window.clearInterval(countdown);
    window.clearTimeout(deadline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
