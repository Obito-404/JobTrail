// Load before Vue so the entrance can start without inline scripts under the local CSP.
if (location.protocol !== 'file:') {
  const html = document.documentElement;
  html.classList.add('m-enter', 'mo-js');
  setTimeout(() => html.classList.add('m-enter-done'), 700);
  setTimeout(() => html.classList.add('mo-safe'), 2500);
}
