// Optional: pings a Telegram channel when picks are published. It says how many
// picks are out and links to the site. It never contains the picks themselves.
export function telegram({ token, chat, siteUrl, base = 'https://api.telegram.org' }) {
  if (!token || !chat) return () => {};
  return (message) => {
    fetch(`${base}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: siteUrl ? `${message}\n${siteUrl}` : message }),
      signal: AbortSignal.timeout(10000),
    }).then(async (r) => {
      if (!r.ok) console.error(`Telegram refused the alert (${r.status}): ${(await r.json().catch(() => ({}))).description || 'no reason given'}`);
    }).catch((e) => console.error(`Telegram alert failed: ${e.message}`));
  };
}
