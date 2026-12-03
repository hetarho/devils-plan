export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const upstream = new URL(env.API_ORIGIN);
    upstream.pathname = url.pathname;
    upstream.search = url.search;
    const apiRequest = new Request(upstream, request);
    apiRequest.headers.delete("Host");
    return fetch(apiRequest, { redirect: "manual" });
  },
};
