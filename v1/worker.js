// v1.timezone.fyi: the site as it was before December 2026. It still runs on
// Netlify, from its last build, and this passes each request to it. Version 1
// writes the host it's asked for into its calendar links, so text answers have
// Netlify's host put back to this one.

const NETLIFY = "timezone-fyi.netlify.app";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const { host } = url;
    if (request.headers.get("X-Forwarded-Proto") === "http") {
      url.protocol = "https:";
      return new Response(null, { status: 301, headers: { Location: url.href } });
    }
    url.protocol = "https:";
    url.host = NETLIFY;
    url.port = "";
    const answer = await fetch(new Request(url, request), { redirect: "manual" });

    const headers = new Headers(answer.headers);
    const location = headers.get("Location");
    if (location) headers.set("Location", location.replaceAll(NETLIFY, host));
    const { status } = answer;
    if (!answer.body || !/^text\/html/i.test(headers.get("Content-Type") ?? ""))
      return new Response(answer.body, { status, headers });
    // The text's length changes with the host
    for (const name of ["Content-Length", "Content-Encoding", "ETag"]) headers.delete(name);
    return new Response((await answer.text()).replaceAll(NETLIFY, host), { status, headers });
  },
};
