// Blocks HatchFeed (agent.meta.ai): it re-downloaded the site images ~44,000 times a week.
// Matches that bot only; WhatsApp/Facebook link previews and search engines are untouched.
export default () =>
  new Response("Forbidden", {
    status: 403,
    headers: { "content-type": "text/plain", "cache-control": "no-store" },
  });

export const config = {
  path: "/*",
  excludedPath: "/robots.txt",
  header: { "user-agent": "HatchFeed" },
};
