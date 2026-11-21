import { handlePublished } from "./published.js";

const CLIP_ID = /^[a-f0-9]{16,64}$/;

function forwarded(request, pathname, context) {
  const url = new URL(request.url);
  url.pathname = pathname;
  if (request.method === "GET" || request.method === "HEAD") {
    return handlePublished(new Request(url, { method: request.method, headers: request.headers }), context);
  }
  return request.arrayBuffer().then((body) => handlePublished(new Request(url, {
    method: request.method,
    headers: request.headers,
    body,
  }), context));
}

/** The request URL is already the public path. */
export function samePath(request, context) {
  return handlePublished(request, context);
}

/** Static hosts mount some routes under `/api` and rewrite the public path onto them. */
export function atPath(pathname) {
  return (request, context) => forwarded(request, pathname, context);
}

export function clipDownload(request, context) {
  const url = new URL(request.url);
  const id = url.pathname.split("/").filter(Boolean).pop() || "";
  if (!CLIP_ID.test(id)) {
    return new Response("Bu bağlantı çalışmıyor. Dosya yok ya da silindi.\n", {
      status: 404,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  return forwarded(request, `/clips/${id}`, context);
}
