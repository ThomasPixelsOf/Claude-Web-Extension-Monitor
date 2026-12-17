// Page d'impression de l'export PDF : affiche le HTML prepare par le popup (mise en page A4), puis ouvre la fenetre d'impression du navigateur.
export {};
void (async () => {
  const { print } = await chrome.storage.session.get('print') as { print?: string };
  if (!print) { document.body.textContent = 'Nothing to print: start the export again from the popup.'; return; }
  await chrome.storage.session.remove('print');
  const doc = new DOMParser().parseFromString(print, 'text/html');
  document.title = doc.title;
  document.head.replaceChildren(...[...doc.head.childNodes].map(n => document.importNode(n, true)));
  document.body.replaceChildren(...[...doc.body.childNodes].map(n => document.importNode(n, true)));
  setTimeout(() => window.print(), 300);
})();
