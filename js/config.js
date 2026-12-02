// Time requests are sent to a small Cloudflare Worker (worker/), which forwards them to Jack's phone
// as a Telegram message. The bot token is a secret stored in the Worker, never in this public site.
window.CAL_CONFIG = {
  relayUrl: 'https://calendar-share-relay.justjack006.workers.dev/request',
  ownerName: 'Jack',
};
