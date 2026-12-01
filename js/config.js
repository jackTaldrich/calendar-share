// Time requests are sent to a small Cloudflare Worker (worker/), which forwards them to Jack's phone
// through ntfy. The ntfy topic is a secret stored in the Worker, never in this public site.
window.CAL_CONFIG = {
  relayUrl: '', // e.g. 'https://calendar-share-relay.<account>.workers.dev/request'; empty = requests off
  ownerName: 'Jack',
};
